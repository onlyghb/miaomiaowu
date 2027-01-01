package validator

import (
	"context"
	"fmt"
	"strings"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/experimental/deprecated"
	"github.com/sagernet/sing-box/option"
	sbjson "github.com/sagernet/sing/common/json"

	"miaomiaowu/internal/singbox"
)

// ValidationLevel 校验级别
type ValidationLevel string

const (
	ErrorLevel   ValidationLevel = "error"
	WarningLevel ValidationLevel = "warning"
	InfoLevel    ValidationLevel = "info"
)

// ValidationIssue 校验问题
type ValidationIssue struct {
	Level      ValidationLevel `json:"level"`
	Message    string          `json:"message"`
	Location   string          `json:"location,omitempty"`
	Field      string          `json:"field,omitempty"`
	AutoFixed  bool            `json:"auto_fixed,omitempty"`
	Deprecated bool            `json:"deprecated,omitempty"`
}

// ValidationResult 校验结果
type ValidationResult struct {
	Valid  bool              `json:"valid"`
	Issues []ValidationIssue `json:"issues"`
}

// ValidateSingboxConfig parses a full sing-box v1.14.x configuration via option.Options
// with include.Context and verifies runtime construction via box.New without starting
// listeners or opening outbound connections.
func ValidateSingboxConfig(raw []byte) *ValidationResult {
	result := &ValidationResult{
		Valid:  true,
		Issues: []ValidationIssue{},
	}

	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		result.Valid = false
		result.Issues = append(result.Issues, ValidationIssue{
			Level:   ErrorLevel,
			Message: "sing-box 配置内容为空",
		})
		return result
	}

	ctx := deprecated.ContextWithCollector(singbox.Context(context.Background()))

	opts, err := sbjson.UnmarshalExtendedContext[option.Options](ctx, []byte(trimmed))
	if err != nil {
		result.Valid = false
		result.Issues = append(result.Issues, ValidationIssue{
			Level:   ErrorLevel,
			Message: fmt.Sprintf("sing-box 配置解析失败: %v", err),
		})
		return result
	}

	// Disable logging during dry-run construction so validation never opens log files or prints noise.
	opts.Log = &option.LogOptions{Disabled: true}

	// Construct Box without calling Start() so no network ports are bound and no outbound connections are opened.
	instance, err := box.New(box.Options{
		Context: ctx,
		Options: opts,
	})
	if err != nil {
		if feature, tags, ok := singbox.ParseBuildTagStubError(err); ok {
			result.Issues = append(result.Issues, ValidationIssue{
				Level:   WarningLevel,
				Message: fmt.Sprintf("当前服务端构建未启用 %s（需要编译标签 -tags %s），已通过 Schema 校验但无法在本机运行该特性", feature, tags),
			})
		} else {
			result.Valid = false
			result.Issues = append(result.Issues, ValidationIssue{
				Level:   ErrorLevel,
				Message: fmt.Sprintf("sing-box 运行时构造校验失败: %v", err),
			})
		}
	} else {
		_ = instance.Close()
	}

	for _, note := range deprecated.Take(ctx) {
		result.Issues = append(result.Issues, ValidationIssue{
			Level:      WarningLevel,
			Field:      note.Name,
			Message:    note.MessageWithLink(),
			Deprecated: true,
		})
	}

	return result
}
