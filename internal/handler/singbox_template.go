package handler

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"regexp"
	"slices"
	"strings"

	"github.com/sagernet/sing-box/experimental/deprecated"
	"github.com/sagernet/sing-box/option"
	sbjson "github.com/sagernet/sing/common/json"

	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/validator"
)

// sing-box 模板。
//
// 与 Surge / Loon / QX 模板同一个思路(模板决定分组和规则,后端只管把节点放进去),
// 但载体不同:模板是一份**完整的 sing-box 配置(JSON)**,扩展名 .json。
//
// 模板按 **sing-box 1.14** 的配置格式来(用户拍板以最新版为准):内置模板用了 1.14 才有的
// http_clients / route.default_http_client,1.13 及以下加载不了。
//
// 没有模板时,改用内置的最小模板(singbox_builtin.go)兜底 —— 以前只下发 {"outbounds": [...]}
// 片段,没有入站、没有路由,官方客户端拿它当远程配置是用不了的。自己的模板优先于内置模板。
//
// 模板里的分组(selector / urltest)用占位符表示「这里放节点」,写法沿用社区里用得最多的
// sing-box-subscribe 模板,现成的模板拿来就能用:
//
//	{ "type": "selector", "tag": "🇭🇰 香港", "outbounds": ["{all}"],
//	  "filter": [ { "action": "include", "keywords": ["🇭🇰|HK|香港"] } ] }
//
//   - "{all}":全部节点(别的 {xxx} 占位符在那个工具里指某一个订阅,这里只有一个节点池,一律当 {all});
//     分组里没写占位符时,等于在成员末尾写了一个 {all} —— 每个分组都会放进节点;
//     不想要的分组写 "include_all": false(写了 {all} 的照样展开);
//   - filter:按顺序执行,include 只留名字匹配的,exclude 去掉匹配的;keywords 是正则,多条之间是「或」。
//     filter、include_all 都不是 sing-box 的字段,输出时去掉。
//
// 筛完一个节点都不剩的分组不删(路由规则还引用着它,删了整份配置加载不了),改成只含直连。

// isSingboxTemplateFile 按扩展名识别 sing-box 模板。
func isSingboxTemplateFile(filename string) bool {
	return strings.HasSuffix(strings.ToLower(filename), ".json")
}

// isSingboxTemplateClientType 判断这次请求能不能套 sing-box 模板。
func isSingboxTemplateClientType(clientType string) bool {
	return strings.EqualFold(strings.TrimSpace(clientType), "sing-box")
}

// stripJSONComments 去掉 // 与 /* */ 注释,以及对象 / 数组末尾多出来的逗号。
// sing-box 自己读配置时两样都容忍,社区模板里也常见;标准库的解析器不认。
func stripJSONComments(src []byte) []byte {
	out := make([]byte, 0, len(src))
	inString := false
	for i := 0; i < len(src); i++ {
		c := src[i]
		if inString {
			out = append(out, c)
			if c == '\\' && i+1 < len(src) {
				i++
				out = append(out, src[i])
			} else if c == '"' {
				inString = false
			}
			continue
		}
		switch {
		case c == '"':
			inString = true
			out = append(out, c)
		case c == '/' && i+1 < len(src) && src[i+1] == '/':
			for i < len(src) && src[i] != '\n' {
				i++
			}
			if i < len(src) {
				out = append(out, '\n')
			}
		case c == '/' && i+1 < len(src) && src[i+1] == '*':
			i += 2
			for i+1 < len(src) && (src[i] != '*' || src[i+1] != '/') {
				i++
			}
			i++
		default:
			out = append(out, c)
		}
	}

	// 末尾逗号:逗号后面(跳过空白)紧跟 } 或 ] 就丢掉。
	cleaned := make([]byte, 0, len(out))
	inString = false
	for i := 0; i < len(out); i++ {
		c := out[i]
		if inString {
			cleaned = append(cleaned, c)
			if c == '\\' && i+1 < len(out) {
				i++
				cleaned = append(cleaned, out[i])
			} else if c == '"' {
				inString = false
			}
			continue
		}
		if c == '"' {
			inString = true
		}
		if c == ',' {
			j := i + 1
			for j < len(out) && (out[j] == ' ' || out[j] == '\t' || out[j] == '\n' || out[j] == '\r') {
				j++
			}
			if j < len(out) && (out[j] == '}' || out[j] == ']') {
				continue
			}
		}
		cleaned = append(cleaned, c)
	}
	return cleaned
}

// sbObject 是保留键顺序的 JSON 对象。
//
// 模板是人写的:type / tag 在前、分组成员在后。用 map 过一遍会按字母重排,下发的配置
// 和用户在面板里看到的模板对不上,出了问题也难比对。所以只动要动的键,其余原样带过去。
type sbObject struct {
	keys []string
	vals map[string]json.RawMessage
}

func parseSBObject(raw []byte) (*sbObject, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	tok, err := dec.Token()
	if err != nil {
		return nil, err
	}
	if d, ok := tok.(json.Delim); !ok || d != '{' {
		return nil, errors.New("不是 JSON 对象")
	}
	obj := &sbObject{vals: make(map[string]json.RawMessage)}
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, err
		}
		key, ok := keyTok.(string)
		if !ok {
			return nil, errors.New("JSON 对象的键不是字符串")
		}
		var val json.RawMessage
		if err := dec.Decode(&val); err != nil {
			return nil, err
		}
		if _, dup := obj.vals[key]; !dup {
			obj.keys = append(obj.keys, key)
		}
		obj.vals[key] = val
	}
	if _, err := dec.Token(); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errors.New("JSON 对象后面还有多余内容")
	}
	return obj, nil
}

// sbObjectFromMap 把产出的节点(map)转成有序对象:type、tag 在前,其余按字母序。
func sbObjectFromMap(m map[string]any) (*sbObject, error) {
	obj := &sbObject{vals: make(map[string]json.RawMessage, len(m))}
	rest := make([]string, 0, len(m))
	for k := range m {
		if k != "type" && k != "tag" {
			rest = append(rest, k)
		}
	}
	slices.Sort(rest)
	for _, k := range append([]string{"type", "tag"}, rest...) {
		v, ok := m[k]
		if !ok {
			continue
		}
		if err := obj.set(k, v); err != nil {
			return nil, err
		}
	}
	return obj, nil
}

func sbMarshal(v any) (json.RawMessage, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false) // 规则集地址里的 & 不要变成 &
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), nil
}

func (o *sbObject) set(key string, v any) error {
	var raw json.RawMessage
	switch t := v.(type) {
	case json.RawMessage:
		raw = t
	case []*sbObject:
		var buf bytes.Buffer
		buf.WriteByte('[')
		for i, item := range t {
			if i > 0 {
				buf.WriteByte(',')
			}
			item.writeTo(&buf)
		}
		buf.WriteByte(']')
		raw = buf.Bytes()
	default:
		m, err := sbMarshal(v)
		if err != nil {
			return err
		}
		raw = m
	}
	if _, exists := o.vals[key]; !exists {
		o.keys = append(o.keys, key)
	}
	o.vals[key] = raw
	return nil
}

func (o *sbObject) del(key string) {
	if _, ok := o.vals[key]; !ok {
		return
	}
	delete(o.vals, key)
	for i, k := range o.keys {
		if k == key {
			o.keys = append(o.keys[:i], o.keys[i+1:]...)
			break
		}
	}
}

// str 取字符串字段;不存在或不是字符串返回 ""。
func (o *sbObject) str(key string) string {
	var s string
	if raw, ok := o.vals[key]; ok {
		_ = json.Unmarshal(raw, &s)
	}
	return s
}

func (o *sbObject) writeTo(buf *bytes.Buffer) {
	buf.WriteByte('{')
	for i, k := range o.keys {
		if i > 0 {
			buf.WriteByte(',')
		}
		name, _ := sbMarshal(k)
		buf.Write(name)
		buf.WriteByte(':')
		buf.Write(o.vals[k])
	}
	buf.WriteByte('}')
}

func (o *sbObject) raw() json.RawMessage {
	var buf bytes.Buffer
	o.writeTo(&buf)
	return buf.Bytes()
}

// objectList 读 key 下的对象数组。键不存在返回空;存在但不是「对象的数组」报错。
func (o *sbObject) objectList(key string) ([]*sbObject, error) {
	raw, ok := o.vals[key]
	if !ok || string(bytes.TrimSpace(raw)) == "null" {
		return nil, nil
	}
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("%s 必须是数组", key)
	}
	list := make([]*sbObject, 0, len(items))
	for i, item := range items {
		obj, err := parseSBObject(item)
		if err != nil {
			return nil, fmt.Errorf("%s 第 %d 项不是对象", key, i+1)
		}
		list = append(list, obj)
	}
	return list, nil
}

// parseSingboxTemplate 把模板读成有序对象(容忍注释和末尾逗号)。
func parseSingboxTemplate(content string) (*sbObject, error) {
	cleaned := bytes.TrimSpace(stripJSONComments([]byte(content)))
	if len(cleaned) == 0 {
		return nil, errors.New("模板内容为空")
	}
	root, err := parseSBObject(cleaned)
	if err != nil {
		var syn *json.SyntaxError
		if errors.As(err, &syn) {
			line, col := jsonOffsetToLineCol(cleaned, syn.Offset)
			return nil, fmt.Errorf("JSON 语法错误(约第 %d 行第 %d 列): %w", line, col, err)
		}
		return nil, fmt.Errorf("JSON 解析失败: %w", err)
	}
	return root, nil
}

func jsonOffsetToLineCol(data []byte, offset int64) (line, col int) {
	line, col = 1, 1
	for i := int64(0); i < offset && i < int64(len(data)); i++ {
		if data[i] == '\n' {
			line++
			col = 1
		} else {
			col++
		}
	}
	return line, col
}

// SingboxTemplateDiagnostic describes a single section/field diagnostic from sing-box 1.14 template validation.
type SingboxTemplateDiagnostic struct {
	Level      string `json:"level"`
	Section    string `json:"section"`
	Field      string `json:"field,omitempty"`
	Message    string `json:"message"`
	Deprecated bool   `json:"deprecated,omitempty"`
}

// SingboxTemplateValidationResult is the structured result returned by template validation and save/upload errors.
type SingboxTemplateValidationResult struct {
	Valid           bool                        `json:"valid"`
	ErrorCount      int                         `json:"error_count"`
	WarningCount    int                         `json:"warning_count"`
	DeprecatedCount int                         `json:"deprecated_count"`
	Diagnostics     []SingboxTemplateDiagnostic `json:"diagnostics"`
}

func (r *SingboxTemplateValidationResult) add(d SingboxTemplateDiagnostic) {
	if d.Level == "" {
		d.Level = "error"
	}
	if d.Section == "" {
		d.Section = "root"
	}
	r.Diagnostics = append(r.Diagnostics, d)
	switch d.Level {
	case "error":
		r.ErrorCount++
		r.Valid = false
	case "warning":
		r.WarningCount++
	}
	if d.Deprecated {
		r.DeprecatedCount++
	}
}

func inferSingboxSectionFromMessage(msg string) string {
	lower := strings.ToLower(msg)
	switch {
	case strings.Contains(lower, "http_client"):
		return "http_clients"
	case strings.Contains(lower, "dns"):
		return "dns"
	case strings.Contains(lower, "route") || strings.Contains(lower, "rule_set") || strings.Contains(lower, "rule["):
		return "route"
	case strings.Contains(lower, "endpoint"):
		return "endpoints"
	case strings.Contains(lower, "outbound"):
		return "outbounds"
	case strings.Contains(lower, "service"):
		return "services"
	case strings.Contains(lower, "inbound"):
		return "inbounds"
	case strings.Contains(lower, "cache_file") || strings.Contains(lower, "rdrc") || strings.Contains(lower, "clash") || strings.Contains(lower, "experimental"):
		return "experimental"
	case strings.Contains(lower, "log"):
		return "log"
	default:
		return "root"
	}
}

func scanDeprecatedKeys(v any, path string, res *SingboxTemplateValidationResult, seen map[string]bool) {
	switch node := v.(type) {
	case map[string]any:
		for k, val := range node {
			childPath := k
			if path != "" {
				childPath = path + "." + k
			}
			if k == "download_detour" && !seen[childPath] {
				seen[childPath] = true
				res.add(SingboxTemplateDiagnostic{
					Level:      "error",
					Section:    inferSingboxSectionFromMessage(childPath),
					Field:      childPath,
					Message:    "检测到已弃用字段 download_detour，sing-box 1.14 请改用 http_clients 与 route.default_http_client",
					Deprecated: true,
				})
			}
			scanDeprecatedKeys(val, childPath, res, seen)
		}
	case []any:
		for i, item := range node {
			scanDeprecatedKeys(item, fmt.Sprintf("%s[%d]", path, i), res, seen)
		}
	}
}

// validateSingboxTemplateDetailed performs full sing-box v1.14.12 schema and structural validation
// and returns structured diagnostics per section/field for UI highlighting.
func validateSingboxTemplateDetailed(content string) *SingboxTemplateValidationResult {
	res := &SingboxTemplateValidationResult{
		Valid:       true,
		Diagnostics: []SingboxTemplateDiagnostic{},
	}

	root, err := parseSingboxTemplate(content)
	if err != nil {
		res.add(SingboxTemplateDiagnostic{
			Level:   "error",
			Section: "root",
			Message: err.Error(),
		})
		return res
	}

	if _, ok := root.vals["outbounds"]; !ok {
		res.add(SingboxTemplateDiagnostic{
			Level:   "error",
			Section: "outbounds",
			Field:   "outbounds",
			Message: "缺少 outbounds:sing-box 模板要是一份完整配置,分组(selector / urltest)写在 outbounds 里",
		})
	}

	seenTags := make(map[string]string)
	for _, key := range []string{"outbounds", "endpoints"} {
		list, err := root.objectList(key)
		if err != nil {
			res.add(SingboxTemplateDiagnostic{
				Level:   "error",
				Section: key,
				Field:   key,
				Message: err.Error(),
			})
			continue
		}
		for i, ob := range list {
			itemField := fmt.Sprintf("%s[%d]", key, i)
			if ob.str("type") == "" {
				res.add(SingboxTemplateDiagnostic{
					Level:   "error",
					Section: key,
					Field:   itemField + ".type",
					Message: fmt.Sprintf("%s 第 %d 项缺少 type", key, i+1),
				})
			}
			tag := ob.str("tag")
			if tag == "" {
				res.add(SingboxTemplateDiagnostic{
					Level:   "error",
					Section: key,
					Field:   itemField + ".tag",
					Message: fmt.Sprintf("%s 第 %d 项缺少 tag", key, i+1),
				})
			} else if isSingboxPlaceholder(tag) {
				res.add(SingboxTemplateDiagnostic{
					Level:   "error",
					Section: key,
					Field:   itemField + ".tag",
					Message: fmt.Sprintf("%s 第 %d 项的 tag 不能是占位符 %s", key, i+1, tag),
				})
			} else if prev, dup := seenTags[tag]; dup {
				res.add(SingboxTemplateDiagnostic{
					Level:   "error",
					Section: key,
					Field:   itemField + ".tag",
					Message: fmt.Sprintf("tag %q 重复(%s 与 %s 里各有一个)", tag, prev, key),
				})
			} else {
				seenTags[tag] = key
			}

			if raw, has := ob.vals["outbounds"]; has {
				var members []string
				if err := json.Unmarshal(raw, &members); err != nil {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: key,
						Field:   itemField + ".outbounds",
						Message: fmt.Sprintf("分组 %q 的 outbounds 必须是字符串数组", tag),
					})
				}
			}
			if raw, has := ob.vals["filter"]; has && string(bytes.TrimSpace(raw)) != "null" {
				var filters []map[string]any
				if err := json.Unmarshal(raw, &filters); err != nil {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: key,
						Field:   itemField + ".filter",
						Message: fmt.Sprintf("分组 %q 的 filter 必须是对象数组", tag),
					})
				}
			}
		}
	}

	// Validate http_clients
	httpClientTags := make(map[string]bool)
	if _, has := root.vals["http_clients"]; has {
		clients, err := root.objectList("http_clients")
		if err != nil {
			res.add(SingboxTemplateDiagnostic{
				Level:   "error",
				Section: "http_clients",
				Field:   "http_clients",
				Message: err.Error(),
			})
		} else {
			for i, client := range clients {
				itemField := fmt.Sprintf("http_clients[%d]", i)
				tag := client.str("tag")
				if tag == "" {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "http_clients",
						Field:   itemField + ".tag",
						Message: fmt.Sprintf("http_clients 第 %d 项缺少 tag", i+1),
					})
				} else if httpClientTags[tag] {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "http_clients",
						Field:   itemField + ".tag",
						Message: fmt.Sprintf("http_clients 的 tag %q 重复", tag),
					})
				} else {
					httpClientTags[tag] = true
				}
				if engine := client.str("engine"); engine != "" && engine != "go" && engine != "apple" {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "http_clients",
						Field:   itemField + ".engine",
						Message: fmt.Sprintf("http_clients[%d] 不支持的 engine %q（仅支持 go 或 apple）", i, engine),
					})
				}
				if rawVer, ok := client.vals["version"]; ok {
					var ver int
					if err := json.Unmarshal(rawVer, &ver); err != nil || ver < 0 || ver > 3 {
						res.add(SingboxTemplateDiagnostic{
							Level:   "error",
							Section: "http_clients",
							Field:   itemField + ".version",
							Message: fmt.Sprintf("http_clients[%d] 的 version 必须为 0-3 之间的整数", i),
						})
					}
				}
			}
		}
	}

	// Validate dns (sing-box 1.14 typed dns.servers)
	if rawDNS, has := root.vals["dns"]; has && string(bytes.TrimSpace(rawDNS)) != "null" {
		dnsObj, err := parseSBObject(rawDNS)
		if err != nil {
			res.add(SingboxTemplateDiagnostic{
				Level:   "error",
				Section: "dns",
				Field:   "dns",
				Message: "dns 必须是对象",
			})
		} else {
			if _, hasServers := dnsObj.vals["servers"]; hasServers {
				servers, err := dnsObj.objectList("servers")
				if err != nil {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "dns",
						Field:   "dns.servers",
						Message: "dns." + err.Error(),
					})
				} else {
					for i, srv := range servers {
						itemField := fmt.Sprintf("dns.servers[%d]", i)
						if srv.str("type") == "" {
							isLegacyAddress := srv.str("address") != ""
							msg := fmt.Sprintf("dns.servers 第 %d 项缺少 type（sing-box 1.14 要求使用 typed DNS 服务器格式，如 https/tls/udp/local）", i+1)
							if isLegacyAddress {
								msg = fmt.Sprintf("dns.servers 第 %d 项使用了已弃用的 legacy address 格式，请改用 sing-box 1.14 的 type + server 格式", i+1)
							}
							res.add(SingboxTemplateDiagnostic{
								Level:      "error",
								Section:    "dns",
								Field:      itemField + ".type",
								Message:    msg,
								Deprecated: isLegacyAddress,
							})
						}
					}
				}
			}
			if _, hasRules := dnsObj.vals["rules"]; hasRules {
				if _, err := dnsObj.objectList("rules"); err != nil {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "dns",
						Field:   "dns.rules",
						Message: "dns." + err.Error(),
					})
				}
			}
		}
	}

	// Validate route (rules, rule_set, default_http_client, deprecated download_detour)
	seenDeprecated := make(map[string]bool)
	if rawRoute, has := root.vals["route"]; has && string(bytes.TrimSpace(rawRoute)) != "null" {
		routeObj, err := parseSBObject(rawRoute)
		if err != nil {
			res.add(SingboxTemplateDiagnostic{
				Level:   "error",
				Section: "route",
				Field:   "route",
				Message: "route 必须是对象",
			})
		} else {
			if defClient := routeObj.str("default_http_client"); defClient != "" && !httpClientTags[defClient] {
				res.add(SingboxTemplateDiagnostic{
					Level:   "error",
					Section: "route",
					Field:   "route.default_http_client",
					Message: fmt.Sprintf("route.default_http_client 引用的 HTTP 客户端 %q 未在 http_clients 中定义", defClient),
				})
			}
			if _, hasRules := routeObj.vals["rules"]; hasRules {
				if _, err := routeObj.objectList("rules"); err != nil {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "route",
						Field:   "route.rules",
						Message: "route." + err.Error(),
					})
				}
			}
			if _, hasRuleSet := routeObj.vals["rule_set"]; hasRuleSet {
				ruleSets, err := routeObj.objectList("rule_set")
				if err != nil {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "route",
						Field:   "route.rule_set",
						Message: "route." + err.Error(),
					})
				} else {
					for i, rs := range ruleSets {
						itemField := fmt.Sprintf("route.rule_set[%d]", i)
						if _, hasDep := rs.vals["download_detour"]; hasDep {
							depField := itemField + ".download_detour"
							seenDeprecated[depField] = true
							res.add(SingboxTemplateDiagnostic{
								Level:      "error",
								Section:    "route",
								Field:      depField,
								Message:    fmt.Sprintf("rule_set[%d] 使用了已弃用的 download_detour，sing-box 1.14 请改用 http_clients 与 route.default_http_client", i),
								Deprecated: true,
							})
						}
						if rawHC, hasHC := rs.vals["http_client"]; hasHC {
							trimmedHC := bytes.TrimSpace(rawHC)
							if len(trimmedHC) > 0 && string(trimmedHC) != "null" {
								switch trimmedHC[0] {
								case '"':
									var hcTag string
									if err := json.Unmarshal(trimmedHC, &hcTag); err != nil {
										res.add(SingboxTemplateDiagnostic{
											Level:   "error",
											Section: "route",
											Field:   itemField + ".http_client",
											Message: fmt.Sprintf("rule_set[%d].http_client 字符串格式无效", i),
										})
									} else if hcTag != "" && !httpClientTags[hcTag] {
										res.add(SingboxTemplateDiagnostic{
											Level:   "error",
											Section: "route",
											Field:   itemField + ".http_client",
											Message: fmt.Sprintf("rule_set[%d] 引用的 http_client %q 未在 http_clients 中定义", i, hcTag),
										})
									}
								case '{':
									inlineHC, err := parseSBObject(trimmedHC)
									if err != nil {
										res.add(SingboxTemplateDiagnostic{
											Level:   "error",
											Section: "route",
											Field:   itemField + ".http_client",
											Message: fmt.Sprintf("rule_set[%d].http_client 内联对象解析失败: %v", i, err),
										})
									} else {
										if engine := inlineHC.str("engine"); engine != "" && engine != "go" && engine != "apple" {
											res.add(SingboxTemplateDiagnostic{
												Level:   "error",
												Section: "route",
												Field:   itemField + ".http_client.engine",
												Message: fmt.Sprintf("rule_set[%d].http_client 不支持的 engine %q（仅支持 go 或 apple）", i, engine),
											})
										}
										if rawVer, ok := inlineHC.vals["version"]; ok && string(bytes.TrimSpace(rawVer)) != "null" {
											var ver int
											if err := json.Unmarshal(rawVer, &ver); err != nil || ver < 0 || ver > 3 {
												res.add(SingboxTemplateDiagnostic{
													Level:   "error",
													Section: "route",
													Field:   itemField + ".http_client.version",
													Message: fmt.Sprintf("rule_set[%d].http_client 的 version 必须为 0-3 之间的整数", i),
												})
											}
										}
										if rawDetour, ok := inlineHC.vals["detour"]; ok && string(bytes.TrimSpace(rawDetour)) != "null" {
											var detour string
											if err := json.Unmarshal(rawDetour, &detour); err != nil {
												res.add(SingboxTemplateDiagnostic{
													Level:   "error",
													Section: "route",
													Field:   itemField + ".http_client.detour",
													Message: fmt.Sprintf("rule_set[%d].http_client.detour 必须是字符串", i),
												})
											} else if detour != "" && len(seenTags) > 0 && !seenTagsContains(seenTags, detour) {
												res.add(SingboxTemplateDiagnostic{
													Level:   "error",
													Section: "route",
													Field:   itemField + ".http_client.detour",
													Message: fmt.Sprintf("rule_set[%d].http_client.detour 引用的出站 %q 未在模板 outbounds/endpoints 中定义", i, detour),
												})
											}
										}
									}
								default:
									res.add(SingboxTemplateDiagnostic{
										Level:   "error",
										Section: "route",
										Field:   itemField + ".http_client",
										Message: fmt.Sprintf("rule_set[%d].http_client 必须是 http_clients 标签字符串或内联对象", i),
									})
								}
							}
						}
					}
				}
			}
		}
	}

	// Validate services
	if _, has := root.vals["services"]; has {
		services, err := root.objectList("services")
		if err != nil {
			res.add(SingboxTemplateDiagnostic{
				Level:   "error",
				Section: "services",
				Field:   "services",
				Message: err.Error(),
			})
		} else {
			for i, svc := range services {
				if svc.str("type") == "" {
					res.add(SingboxTemplateDiagnostic{
						Level:   "error",
						Section: "services",
						Field:   fmt.Sprintf("services[%d].type", i),
						Message: fmt.Sprintf("services 第 %d 项缺少 type", i+1),
					})
				}
			}
		}
	}

	// Scan for any other deprecated download_detour usages anywhere in the template
	var genericDoc any
	if err := json.Unmarshal(root.raw(), &genericDoc); err == nil {
		scanDeprecatedKeys(genericDoc, "", res, seenDeprecated)
	}

	// Strict sing-box v1.14.12 schema check via option.Options (stripping template-only filter/include_all keys)
	if res.ErrorCount == 0 {
		stripped, err := parseSBObject(root.raw())
		if err == nil {
			if obs, err := stripped.objectList("outbounds"); err == nil {
				for _, ob := range obs {
					ob.del("filter")
					ob.del("include_all")
				}
				_ = stripped.set("outbounds", obs)
			}
			ctx := singbox.Context(context.Background())
			if _, err := sbjson.UnmarshalExtendedContext[option.Options](ctx, stripped.raw()); err != nil {
				res.add(SingboxTemplateDiagnostic{
					Level:   "error",
					Section: inferSingboxSectionFromMessage(err.Error()),
					Message: fmt.Sprintf("sing-box 1.14 schema 校验失败: %v", err),
				})
			}
		}
	}

	// Dry-run runtime validation with a probe direct node injected
	if res.ErrorCount == 0 {
		probeNode := []singboxNodeInput{
			{
				Tag:          "__mmw_validation_probe__",
				ResourceKind: singbox.ResourceKindOutbound,
				Data: map[string]any{
					"type": "direct",
					"tag":  "__mmw_validation_probe__",
				},
				Selectable: true,
			},
		}
		if synthesized, err := injectSingboxNodesIntoTemplate(content, probeNode, nil); err != nil {
			res.add(SingboxTemplateDiagnostic{
				Level:   "error",
				Section: inferSingboxSectionFromMessage(err.Error()),
				Message: err.Error(),
			})
		} else {
			vRes := validator.ValidateSingboxConfig([]byte(synthesized))
			for _, issue := range vRes.Issues {
				switch issue.Level {
				case validator.ErrorLevel:
					res.add(SingboxTemplateDiagnostic{
						Level:      "error",
						Section:    inferSingboxSectionFromMessage(issue.Message),
						Field:      issue.Field,
						Message:    issue.Message,
						Deprecated: issue.Deprecated,
					})
				case validator.WarningLevel:
					// Deduplicate download_detour which is already reported as a blocking error.
					if issue.Deprecated && (issue.Field == deprecated.OptionLegacyRuleSetDownloadDetour.Name ||
						strings.Contains(strings.ToLower(issue.Message), "download_detour")) && len(seenDeprecated) > 0 {
						continue
					}
					res.add(SingboxTemplateDiagnostic{
						Level:      "warning",
						Section:    inferSingboxSectionFromMessage(issue.Message),
						Field:      issue.Field,
						Message:    issue.Message,
						Deprecated: issue.Deprecated,
					})
				}
			}
		}
	}

	return res
}

var singboxPlaceholderRe = regexp.MustCompile(`^\{[^{}]*\}$`)

func isSingboxPlaceholder(s string) bool {
	return singboxPlaceholderRe.MatchString(strings.TrimSpace(s))
}

// singboxIncludeAllDisabled 分组上明确写了 "include_all": false。
func singboxIncludeAllDisabled(raw json.RawMessage) bool {
	var v bool
	return len(raw) > 0 && json.Unmarshal(raw, &v) == nil && !v
}

// applySingboxFilters 按分组的 filter 依次筛节点名。写法不认识的条目跳过(等于没写)。
func applySingboxFilters(tags []string, raw json.RawMessage) []string {
	if len(raw) == 0 {
		return tags
	}
	var filters []struct {
		Action   string `json:"action"`
		Keywords any    `json:"keywords"`
	}
	if err := json.Unmarshal(raw, &filters); err != nil {
		return tags
	}
	for _, f := range filters {
		var keywords []string
		switch k := f.Keywords.(type) {
		case string:
			keywords = []string{k}
		case []any:
			for _, item := range k {
				if s, ok := item.(string); ok {
					keywords = append(keywords, s)
				}
			}
		}
		pattern := strings.Join(keywords, "|")
		if strings.TrimSpace(pattern) == "" {
			continue
		}
		include := !strings.EqualFold(strings.TrimSpace(f.Action), "exclude")
		match := singboxKeywordMatcher(pattern)
		kept := make([]string, 0, len(tags))
		for _, tag := range tags {
			if match(tag) == include {
				kept = append(kept, tag)
			}
		}
		tags = kept
	}
	return tags
}

// singboxKeywordMatcher 关键字按正则匹配。社区模板是照 Python 的正则写的,个别写法
// (如前瞻 (?!...))Go 不支持 —— 编译不过时退回「按 | 拆开、逐个做子串匹配」,不让整组失效。
func singboxKeywordMatcher(pattern string) func(string) bool {
	if re, err := regexp.Compile(pattern); err == nil {
		return re.MatchString
	}
	logger.Info("[sing-box模板] 筛选关键字不是 Go 支持的正则,按子串匹配", "keywords", pattern)
	parts := strings.Split(pattern, "|")
	return func(s string) bool {
		for _, p := range parts {
			if p != "" && strings.Contains(s, p) {
				return true
			}
		}
		return false
	}
}

// pruneSingboxDanglingRefs 清掉模板里指向不存在出站的引用。
//
// 在面板里删掉一个分组、或者规则直接指向的节点这次没下发,模板的路由规则就会指向一个不存在的出站,
// sing-box 遇到这种配置是整份拒载。与其让用户拿到一份打不开的配置,不如让这部分流量落到默认出站:
//   - 路由规则的 outbound 不存在 → 去掉这条规则;
//   - route.final 不存在 → 去掉(sing-box 用第一个出站);
//   - 递归清理 http_clients、内联 route.rule_set[].http_client、endpoints、services、dns.servers
//     及嵌套 dialer 对象中指向不存在出站的 detour 字符串（改为直连），同时保留 JSON 键顺序。
func pruneSingboxDanglingRefs(root *sbObject, alive map[string]bool) error {
	if _, err := root.objectList("http_clients"); err != nil {
		return fmt.Errorf("sing-box 模板的 %w", err)
	}
	if raw, ok := root.vals["route"]; ok {
		route, err := parseSBObject(raw)
		if err != nil {
			return errors.New("sing-box 模板的 route 必须是对象")
		}
		changed := false
		if final := route.str("final"); final != "" && !alive[final] {
			logger.Warn("[sing-box模板] route.final 指向不存在的出站,已去掉", "final", final)
			route.del("final")
			changed = true
		}
		rules, err := route.objectList("rules")
		if err != nil {
			return fmt.Errorf("sing-box 模板的 route.%w", err)
		}
		kept := make([]*sbObject, 0, len(rules))
		for _, rule := range rules {
			if ob := rule.str("outbound"); ob != "" && !alive[ob] {
				logger.Warn("[sing-box模板] 路由规则指向不存在的出站,已去掉这条规则", "outbound", ob)
				changed = true
				continue
			}
			kept = append(kept, rule)
		}
		if changed {
			if _, has := route.vals["rules"]; has {
				if err := route.set("rules", kept); err != nil {
					return err
				}
			}
			if err := root.set("route", route.raw()); err != nil {
				return err
			}
		}
	}
	if raw, ok := root.vals["dns"]; ok {
		dns, err := parseSBObject(raw)
		if err != nil {
			return errors.New("sing-box 模板的 dns 必须是对象")
		}
		if _, err := dns.objectList("servers"); err != nil {
			return fmt.Errorf("sing-box 模板的 dns.%w", err)
		}
	}

	pruneDanglingDetoursInObject(root, alive, "", false)
	return nil
}

func seenTagsContains(seen map[string]string, tag string) bool {
	_, ok := seen[tag]
	return ok
}

// pruneDanglingDetoursInObject recursively walks an sbObject in key order and deletes any string
// "detour" field whose value is non-empty and not in alive, without touching outbounds group member arrays.
func pruneDanglingDetoursInObject(obj *sbObject, alive map[string]bool, path string, inTopLevelOutbound bool) bool {
	changed := false
	keys := append([]string(nil), obj.keys...)
	for _, k := range keys {
		raw, ok := obj.vals[k]
		if !ok {
			continue
		}
		// Never alter selector/urltest group member arrays ("outbounds": [...]).
		if inTopLevelOutbound && k == "outbounds" {
			continue
		}
		childPath := k
		if path != "" {
			childPath = path + "." + k
		}
		trimmed := bytes.TrimSpace(raw)
		if len(trimmed) == 0 {
			continue
		}
		if k == "detour" && trimmed[0] == '"' {
			var d string
			if err := json.Unmarshal(trimmed, &d); err == nil && d != "" && !alive[d] {
				logger.Warn("[sing-box模板] detour 指向不存在的出站,已去掉", "path", childPath, "detour", d)
				obj.del(k)
				changed = true
			}
			continue
		}
		switch trimmed[0] {
		case '{':
			child, err := parseSBObject(trimmed)
			if err != nil {
				continue
			}
			if pruneDanglingDetoursInObject(child, alive, childPath, false) {
				_ = obj.set(k, child.raw())
				changed = true
			}
		case '[':
			isOutboundsList := path == "" && k == "outbounds"
			if updated, ok := pruneDanglingDetoursInArray(trimmed, alive, childPath, isOutboundsList); ok {
				_ = obj.set(k, updated)
				changed = true
			}
		}
	}
	return changed
}

func pruneDanglingDetoursInArray(raw json.RawMessage, alive map[string]bool, path string, isTopLevelOutbounds bool) (json.RawMessage, bool) {
	var elems []json.RawMessage
	if err := json.Unmarshal(raw, &elems); err != nil {
		return nil, false
	}
	changed := false
	for i, elem := range elems {
		trimmed := bytes.TrimSpace(elem)
		if len(trimmed) == 0 {
			continue
		}
		elemPath := fmt.Sprintf("%s[%d]", path, i)
		switch trimmed[0] {
		case '{':
			child, err := parseSBObject(trimmed)
			if err != nil {
				continue
			}
			if pruneDanglingDetoursInObject(child, alive, elemPath, isTopLevelOutbounds) {
				elems[i] = child.raw()
				changed = true
			}
		case '[':
			if updated, ok := pruneDanglingDetoursInArray(trimmed, alive, elemPath, false); ok {
				elems[i] = updated
				changed = true
			}
		}
	}
	if !changed {
		return nil, false
	}
	var buf bytes.Buffer
	buf.WriteByte('[')
	for i, elem := range elems {
		if i > 0 {
			buf.WriteByte(',')
		}
		buf.Write(elem)
	}
	buf.WriteByte(']')
	return buf.Bytes(), true
}

// singboxUnloadableReason 这个出站会不会让官方 sing-box 拒绝加载**整份**配置;不会返回 ""。
//
// 套了模板的订阅是要直接当配置跑的,sing-box 解析配置时任何一个出站不合格都是整份拒载 ——
// 一个坏节点就让用户所有节点都用不了。sing-box v1.14 已原生支持 snell 出站，不再过滤 snell。
//   - REALITY 公钥不是 32 字节:节点数据不全(公钥为空)时 sing-box 报 invalid public_key。
func singboxUnloadableReason(item map[string]any) string {
	tls, _ := item["tls"].(map[string]any)
	reality, _ := tls["reality"].(map[string]any)
	if enabled, _ := reality["enabled"].(bool); enabled {
		publicKey, _ := reality["public_key"].(string)
		raw, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(strings.TrimSpace(publicKey), "="))
		if err != nil || len(raw) != 32 {
			return "REALITY 公钥无效"
		}
	}
	return ""
}

// singboxNodeInput represents a canonical sing-box v1.14 outbound or endpoint ready for direct template injection.
type singboxNodeInput struct {
	Tag          string
	ResourceKind string
	Data         map[string]any
	Selectable   bool
}

// injectProxiesIntoSingboxTemplate converts legacy proxy maps (or already-canonical sing-box maps)
// and injects them into a sing-box template without render-time substore.NewSingboxProducer().Produce calls.
func injectProxiesIntoSingboxTemplate(templateContent string, proxies []map[string]any, relayGroups []map[string]any) (string, error) {
	nodes := make([]singboxNodeInput, 0, len(proxies))
	for _, p := range proxies {
		if p == nil {
			continue
		}
		if singbox.LooksLikeSingboxConfig(p) {
			cloned := make(map[string]any, len(p))
			maps.Copy(cloned, p)
			tag, _ := cloned["tag"].(string)
			if tag == "" {
				tag, _ = cloned["name"].(string)
				if tag != "" {
					cloned["tag"] = tag
				}
			}
			if tag == "" {
				continue
			}
			typ, _ := cloned["type"].(string)
			nodes = append(nodes, singboxNodeInput{
				Tag:          tag,
				ResourceKind: singbox.NormalizeResourceKind("", typ),
				Data:         cloned,
				Selectable:   true,
			})
			continue
		}

		tag, _ := p["name"].(string)
		if tag == "" {
			tag, _ = p["tag"].(string)
		}
		data, kind, err := singbox.ConvertClashProxyToSingbox(p)
		if err != nil {
			logger.Warn("[sing-box模板] 节点转换失败，本次跳过", "tag", tag, "error", err)
			continue
		}
		if dp, _ := p["dialer-proxy"].(string); dp != "" {
			if _, hasDetour := data["detour"]; !hasDetour {
				data["detour"] = dp
			}
		}
		if dataTag, _ := data["tag"].(string); dataTag != "" {
			tag = dataTag
		} else if tag != "" {
			data["tag"] = tag
		}
		nodes = append(nodes, singboxNodeInput{
			Tag:          tag,
			ResourceKind: kind,
			Data:         data,
			Selectable:   true,
		})
	}
	return injectSingboxNodesIntoTemplate(templateContent, nodes, relayGroups)
}

// injectSingboxNodesIntoTemplate 把规范化的 sing-box 节点（outbounds 与 endpoints）直接注入模板，产出完整配置。
//
// relayGroups 是动态生成的中转组，模板里没有；节点的 detour 指向它们，
// 所以要一起变成 urltest 出站，否则引用悬空、sing-box 整份拒载。
func injectSingboxNodesIntoTemplate(templateContent string, nodes []singboxNodeInput, relayGroups []map[string]any) (string, error) {
	root, err := parseSingboxTemplate(templateContent)
	if err != nil {
		return "", fmt.Errorf("sing-box 模板无法解析: %w", err)
	}
	tplOutbounds, err := root.objectList("outbounds")
	if err != nil {
		return "", fmt.Errorf("sing-box 模板无法解析: %w", err)
	}
	tplEndpoints, err := root.objectList("endpoints")
	if err != nil {
		return "", fmt.Errorf("sing-box 模板无法解析: %w", err)
	}

	// alive:此刻能被引用的全部 tag(模板自带的 + 节点 + 中转组)。
	alive := make(map[string]bool)
	directTag := ""
	for _, ob := range append(append([]*sbObject{}, tplOutbounds...), tplEndpoints...) {
		alive[ob.str("tag")] = true
	}
	for _, ob := range tplOutbounds {
		if ob.str("type") == "direct" {
			directTag = ob.str("tag")
			break
		}
	}

	type nodeItem struct {
		tag          string
		resourceKind string
		data         map[string]any
		selectable   bool
		dropped      bool
	}
	items := make([]*nodeItem, 0, len(nodes))
	for _, node := range nodes {
		if node.Data == nil {
			continue
		}
		tag := strings.TrimSpace(node.Tag)
		if tag == "" {
			tag, _ = node.Data["tag"].(string)
			tag = strings.TrimSpace(tag)
		}
		if tag == "" {
			continue
		}
		node.Data["tag"] = tag
		if reason := singboxUnloadableReason(node.Data); reason != "" {
			logger.Warn("[sing-box模板] 节点会让 sing-box 拒绝加载整份配置,本次不下发", "tag", tag, "reason", reason)
			continue
		}
		if alive[tag] {
			// 与模板里的出站(或前面的节点)重名:sing-box 不允许 tag 重复,后来的让路。
			logger.Warn("[sing-box模板] 节点名与已有出站重名,本次不下发", "tag", tag)
			continue
		}
		alive[tag] = true
		typ, _ := node.Data["type"].(string)
		kind := singbox.NormalizeResourceKind(node.ResourceKind, typ)
		items = append(items, &nodeItem{
			tag:          tag,
			resourceKind: kind,
			data:         node.Data,
			selectable:   node.Selectable,
		})
	}
	if len(items) < len(nodes) {
		logger.Info("[sing-box模板] 部分节点 sing-box 不支持、加载不了或重名,已跳过",
			"total", len(nodes), "outbounds", len(items))
	}

	// 中转组。
	relays := parseRelayGroups(relayGroups, alive, relayGroupParseOptions{})

	// 去悬空引用,反复做到不再变化:中转组的成员没了 → 组没了 → 走这个组的节点也不能发
	// (detour 指向不存在的出站,sing-box 整份拒载;把 detour 摘掉让它直连落地更糟,绕过了入口)。
	pruneNodes := make([]relayPruneNode, len(items))
	for i, it := range items {
		pruneNodes[i] = relayPruneNode{
			name:    it.tag,
			data:    it.data,
			dropped: &it.dropped,
		}
	}
	pruneRelayGraph(relays, pruneNodes, alive, "detour", func(tag, detour string) {
		logger.Warn("[sing-box模板] 节点的前置出站不在本次订阅里,本次不下发", "tag", tag, "detour", detour)
	})

	var selectable []string
	for _, it := range items {
		if !it.dropped && it.selectable {
			selectable = append(selectable, it.tag)
		}
	}

	// 展开模板里的分组。
	needDirect := false
	for _, ob := range tplOutbounds {
		raw, isGroup := ob.vals["outbounds"]
		if !isGroup {
			ob.del("filter")
			ob.del("include_all")
			continue
		}
		var members []string
		if err := json.Unmarshal(raw, &members); err != nil {
			return "", fmt.Errorf("sing-box 模板分组 %q 的 outbounds 必须是字符串数组", ob.str("tag"))
		}
		self := ob.str("tag")
		filtered := applySingboxFilters(selectable, ob.vals["filter"])
		seen := make(map[string]bool)
		expanded := make([]string, 0, len(members)+len(filtered))
		add := func(tag string) {
			if tag == self || seen[tag] || !alive[tag] {
				return
			}
			seen[tag] = true
			expanded = append(expanded, tag)
		}
		hasPlaceholder := false
		for _, m := range members {
			if isSingboxPlaceholder(m) {
				hasPlaceholder = true
				for _, tag := range filtered {
					add(tag)
				}
				continue
			}
			add(m)
		}
		// 没写占位符的分组也放进全部节点(接在模板写的成员后面,filter 照样生效);
		// 模板里给分组写了 "include_all": false 的不放 —— 只想选别的分组时用。
		if !hasPlaceholder && !singboxIncludeAllDisabled(ob.vals["include_all"]) {
			for _, tag := range filtered {
				add(tag)
			}
		}
		if len(expanded) == 0 {
			if directTag == "" {
				needDirect = true
				directTag = "direct"
				for alive[directTag] {
					directTag += "-out"
				}
				alive[directTag] = true
			}
			expanded = []string{directTag}
		}
		if err := ob.set("outbounds", expanded); err != nil {
			return "", err
		}
		if def := ob.str("default"); def != "" {
			found := slices.Contains(expanded, def)
			if !found {
				ob.del("default")
			}
		}
		ob.del("filter")
		ob.del("include_all")
	}

	outbounds := append([]*sbObject{}, tplOutbounds...)
	if needDirect {
		direct, _ := sbObjectFromMap(map[string]any{"type": "direct", "tag": directTag})
		outbounds = append(outbounds, direct)
	}
	for _, rg := range relays {
		if rg.dead {
			continue
		}
		group := &sbObject{vals: make(map[string]json.RawMessage)}
		_ = group.set("type", "urltest")
		_ = group.set("tag", rg.name)
		_ = group.set("outbounds", rg.members)
		_ = group.set("url", rg.url)
		_ = group.set("interval", fmt.Sprintf("%ds", rg.interval))
		_ = group.set("tolerance", 50)
		outbounds = append(outbounds, group)
	}
	endpoints := append([]*sbObject{}, tplEndpoints...)
	for _, it := range items {
		if it.dropped {
			continue
		}
		obj, err := sbObjectFromMap(it.data)
		if err != nil {
			return "", err
		}
		// WireGuard / Tailscale 等在 sing-box 里是 endpoint,不是出站。
		typ, _ := it.data["type"].(string)
		if it.resourceKind == singbox.ResourceKindEndpoint || singbox.IsEndpointType(typ) {
			endpoints = append(endpoints, obj)
		} else {
			outbounds = append(outbounds, obj)
		}
	}

	if err := root.set("outbounds", outbounds); err != nil {
		return "", err
	}
	if _, had := root.vals["endpoints"]; had || len(endpoints) > 0 {
		if err := root.set("endpoints", endpoints); err != nil {
			return "", err
		}
	}
	if err := pruneSingboxDanglingRefs(root, alive); err != nil {
		return "", err
	}

	var compact bytes.Buffer
	root.writeTo(&compact)
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, compact.Bytes(), "", "  "); err != nil {
		return "", err
	}
	pretty.WriteByte('\n')
	return pretty.String(), nil
}
