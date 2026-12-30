package validator

import (
	"context"
	"fmt"
	"strings"

	box "github.com/sagernet/sing-box"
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
	Level     ValidationLevel `json:"level"`
	Message   string          `json:"message"`
	Location  string          `json:"location,omitempty"`
	Field     string          `json:"field,omitempty"`
	AutoFixed bool            `json:"auto_fixed,omitempty"`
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

	ctx := singbox.Context(context.Background())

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
		result.Valid = false
		result.Issues = append(result.Issues, ValidationIssue{
			Level:   ErrorLevel,
			Message: fmt.Sprintf("sing-box 运行时构造校验失败: %v", err),
		})
		return result
	}
	_ = instance.Close()

	return result
}

// FormatValidationIssues 格式化校验结果为用户友好的消息
func FormatValidationIssues(issues []ValidationIssue) string {
	if len(issues) == 0 {
		return "✅ sing-box 配置校验通过"
	}

	var errs []ValidationIssue
	var warnings []ValidationIssue

	for _, issue := range issues {
		switch issue.Level {
		case ErrorLevel:
			errs = append(errs, issue)
		case WarningLevel:
			warnings = append(warnings, issue)
		}
	}

	var message strings.Builder
	if len(errs) > 0 {
		message.WriteString(fmt.Sprintf("❌ 发现 %d 个错误:\n", len(errs)))
		for i, issue := range errs {
			message.WriteString(fmt.Sprintf("  %d. %s\n", i+1, issue.Message))
			if issue.Location != "" {
				message.WriteString(fmt.Sprintf("     位置: %s\n", issue.Location))
			}
		}
	}
	if len(warnings) > 0 {
		if message.Len() > 0 {
			message.WriteString("\n")
		}
		message.WriteString(fmt.Sprintf("⚠️ 发现 %d 个警告:\n", len(warnings)))
		for i, issue := range warnings {
			message.WriteString(fmt.Sprintf("  %d. %s\n", i+1, issue.Message))
		}
	}

	return message.String()
}
