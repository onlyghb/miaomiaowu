package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	SubscribeTypeCreate = "create"
	SubscribeTypeImport = "import"
	SubscribeTypeUpload = "upload"
)

const subscribeFileSelectColumns = `id, name, COALESCE(description, ''), url, type, filename, COALESCE(file_short_code, ''), COALESCE(custom_short_code, ''), COALESCE(template_filename, ''), COALESCE(selected_tags, '[]'), COALESCE(selected_node_ids, '[]'), expire_at, COALESCE(raw_output, 0), COALESCE(sort_order, 0), created_at, updated_at, traffic_limit, COALESCE(all_nodes, 0)`

func parseSubscribeFileJSONFields(file *SubscribeFile, tagsJSON, nodeIDsJSON string) {
	if tagsJSON != "" && tagsJSON != "[]" {
		_ = json.Unmarshal([]byte(tagsJSON), &file.SelectedTags)
	}
	if nodeIDsJSON != "" && nodeIDsJSON != "[]" {
		_ = json.Unmarshal([]byte(nodeIDsJSON), &file.SelectedNodeIDs)
	}
}

func scanSubscribeFile(scanner rowScanner) (SubscribeFile, error) {
	var file SubscribeFile
	var rawOutput int
	var expireAt sql.NullTime
	var selectedTagsJSON, selectedNodeIDsJSON string
	var trafficLimit sql.NullFloat64
	if err := scanner.Scan(&file.ID, &file.Name, &file.Description, &file.URL, &file.Type, &file.Filename, &file.FileShortCode, &file.CustomShortCode, &file.TemplateFilename, &selectedTagsJSON, &selectedNodeIDsJSON, &expireAt, &rawOutput, &file.SortOrder, &file.CreatedAt, &file.UpdatedAt, &trafficLimit, &file.AllNodes); err != nil {
		return SubscribeFile{}, err
	}
	file.RawOutput = rawOutput != 0
	if expireAt.Valid {
		file.ExpireAt = &expireAt.Time
	}
	if trafficLimit.Valid {
		v := trafficLimit.Float64
		file.TrafficLimit = &v
	}
	parseSubscribeFileJSONFields(&file, selectedTagsJSON, selectedNodeIDsJSON)
	return file, nil
}

func scanSubscribeFiles(rows *sql.Rows, iterateErrPrefix string) ([]SubscribeFile, error) {
	var files []SubscribeFile
	for rows.Next() {
		file, err := scanSubscribeFile(rows)
		if err != nil {
			return nil, fmt.Errorf("scan subscribe file: %w", err)
		}
		files = append(files, file)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("%s: %w", iterateErrPrefix, err)
	}

	return files, nil
}

func serializeInt64Slice(ids []int64) string {
	if len(ids) == 0 {
		return "[]"
	}
	b, err := json.Marshal(ids)
	if err != nil {
		return "[]"
	}
	return string(b)
}

// ListSubscribeFiles returns all subscribe files ordered by creation time.
func (r *TrafficRepository) ListSubscribeFiles(ctx context.Context) ([]SubscribeFile, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("traffic repository not initialized")
	}

	rows, err := r.db.QueryContext(ctx, `SELECT `+subscribeFileSelectColumns+` FROM subscribe_files ORDER BY sort_order ASC, created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("list subscribe files: %w", err)
	}
	defer rows.Close()

	return scanSubscribeFiles(rows, "iterate subscribe files")
}

// GetSubscribeFileByID retrieves a subscribe file by ID.
func (r *TrafficRepository) GetSubscribeFileByID(ctx context.Context, id int64) (SubscribeFile, error) {
	var file SubscribeFile
	if r == nil || r.db == nil {
		return file, errors.New("traffic repository not initialized")
	}

	if id <= 0 {
		return file, errors.New("subscribe file id is required")
	}

	row := r.db.QueryRowContext(ctx, `SELECT `+subscribeFileSelectColumns+` FROM subscribe_files WHERE id = ? LIMIT 1`, id)
	file, err := scanSubscribeFile(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return file, ErrSubscribeFileNotFound
		}
		return file, fmt.Errorf("get subscribe file: %w", err)
	}

	return file, nil
}

// GetSubscribeFileByName retrieves a subscribe file by name.
func (r *TrafficRepository) GetSubscribeFileByName(ctx context.Context, name string) (SubscribeFile, error) {
	var file SubscribeFile
	if r == nil || r.db == nil {
		return file, errors.New("traffic repository not initialized")
	}

	name = strings.TrimSpace(name)
	if name == "" {
		return file, errors.New("subscribe file name is required")
	}

	row := r.db.QueryRowContext(ctx, `SELECT `+subscribeFileSelectColumns+` FROM subscribe_files WHERE name = ? LIMIT 1`, name)
	file, err := scanSubscribeFile(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return file, ErrSubscribeFileNotFound
		}
		return file, fmt.Errorf("get subscribe file by name: %w", err)
	}

	return file, nil
}

// GetSubscribeFileByFilename retrieves a subscribe file by filename.
func (r *TrafficRepository) GetSubscribeFileByFilename(ctx context.Context, filename string) (SubscribeFile, error) {
	var file SubscribeFile
	if r == nil || r.db == nil {
		return file, errors.New("traffic repository not initialized")
	}

	filename = strings.TrimSpace(filename)
	if filename == "" {
		return file, errors.New("subscribe file filename is required")
	}

	row := r.db.QueryRowContext(ctx, `SELECT `+subscribeFileSelectColumns+` FROM subscribe_files WHERE filename = ? LIMIT 1`, filename)
	file, err := scanSubscribeFile(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return file, ErrSubscribeFileNotFound
		}
		return file, fmt.Errorf("get subscribe file by filename: %w", err)
	}

	return file, nil
}

type preparedSubscribeFileWrite struct {
	file             SubscribeFile
	expireAt         any
	rawOutput        int
	selectedTagsJSON string
	selectedNodeIDs  string
}

func prepareSubscribeFileWrite(file SubscribeFile) (preparedSubscribeFileWrite, error) {
	file.Name = strings.TrimSpace(file.Name)
	file.Description = strings.TrimSpace(file.Description)
	file.URL = strings.TrimSpace(file.URL)
	file.Type = strings.ToLower(strings.TrimSpace(file.Type))
	file.Filename = strings.TrimSpace(file.Filename)

	if file.Name == "" {
		return preparedSubscribeFileWrite{}, errors.New("subscribe file name is required")
	}
	if file.Type != SubscribeTypeCreate && file.Type != SubscribeTypeImport && file.Type != SubscribeTypeUpload {
		return preparedSubscribeFileWrite{}, errors.New("invalid subscribe file type")
	}
	// URL只对import类型必填，upload类型可以为空
	if file.Type == SubscribeTypeImport && file.URL == "" {
		return preparedSubscribeFileWrite{}, errors.New("subscribe file url is required")
	}
	if file.Filename == "" {
		return preparedSubscribeFileWrite{}, errors.New("subscribe file filename is required")
	}

	var expireAt any
	if file.ExpireAt != nil {
		expireAt = *file.ExpireAt
	}
	// Serialize JSON fields
	selectedTagsJSON := "[]"
	if len(file.SelectedTags) > 0 {
		if tagsBytes, err := json.Marshal(file.SelectedTags); err == nil {
			selectedTagsJSON = string(tagsBytes)
		}
	}
	selectedNodeIDsJSON := serializeInt64Slice(file.SelectedNodeIDs)
	rawOutput := 0
	if file.RawOutput {
		rawOutput = 1
	}

	return preparedSubscribeFileWrite{
		file:             file,
		expireAt:         expireAt,
		rawOutput:        rawOutput,
		selectedTagsJSON: selectedTagsJSON,
		selectedNodeIDs:  selectedNodeIDsJSON,
	}, nil
}

// CreateSubscribeFile inserts a new subscribe file record.
func (r *TrafficRepository) CreateSubscribeFile(ctx context.Context, file SubscribeFile) (SubscribeFile, error) {
	if r == nil || r.db == nil {
		return SubscribeFile{}, errors.New("traffic repository not initialized")
	}

	prepared, err := prepareSubscribeFileWrite(file)
	if err != nil {
		return SubscribeFile{}, err
	}

	// Generate file short code with retry logic for collision handling
	const maxRetries = 10
	for range maxRetries {
		newFileShortCode, err := generateFileShortCode()
		if err != nil {
			return SubscribeFile{}, fmt.Errorf("generate file short code: %w", err)
		}

		// template_filename 默认为空，创建时不绑定模板
		res, err := r.db.ExecContext(ctx, `INSERT INTO subscribe_files (name, description, url, type, filename, file_short_code, custom_short_code, template_filename, selected_tags, selected_node_ids, expire_at, raw_output, traffic_limit, all_nodes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			prepared.file.Name, prepared.file.Description, prepared.file.URL, prepared.file.Type, prepared.file.Filename, newFileShortCode, prepared.file.CustomShortCode, prepared.file.TemplateFilename, prepared.selectedTagsJSON, prepared.selectedNodeIDs, prepared.expireAt, prepared.rawOutput, prepared.file.TrafficLimit, prepared.file.AllNodes)
		if err != nil {
			if strings.Contains(strings.ToLower(err.Error()), "unique") && strings.Contains(strings.ToLower(err.Error()), "file_short_code") {
				// File short code collision, retry
				continue
			}
			if strings.Contains(strings.ToLower(err.Error()), "unique") {
				return SubscribeFile{}, ErrSubscribeFileExists
			}
			return SubscribeFile{}, fmt.Errorf("create subscribe file: %w", err)
		}

		id, err := res.LastInsertId()
		if err != nil {
			return SubscribeFile{}, fmt.Errorf("fetch subscribe file id: %w", err)
		}

		return r.GetSubscribeFileByID(ctx, id)
	}

	return SubscribeFile{}, errors.New("failed to generate unique file short code after retries")
}

// UpdateSubscribeFile updates an existing subscribe file record.
func (r *TrafficRepository) UpdateSubscribeFile(ctx context.Context, file SubscribeFile) (SubscribeFile, error) {
	if r == nil || r.db == nil {
		return SubscribeFile{}, errors.New("traffic repository not initialized")
	}

	if file.ID <= 0 {
		return SubscribeFile{}, errors.New("subscribe file id is required")
	}

	prepared, err := prepareSubscribeFileWrite(file)
	if err != nil {
		return SubscribeFile{}, err
	}

	res, err := r.db.ExecContext(ctx, `UPDATE subscribe_files SET name = ?, description = ?, url = ?, type = ?, filename = ?, template_filename = ?, selected_tags = ?, selected_node_ids = ?, custom_short_code = ?, expire_at = ?, raw_output = ?, traffic_limit = ?, all_nodes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
		prepared.file.Name, prepared.file.Description, prepared.file.URL, prepared.file.Type, prepared.file.Filename, prepared.file.TemplateFilename, prepared.selectedTagsJSON, prepared.selectedNodeIDs, prepared.file.CustomShortCode, prepared.expireAt, prepared.rawOutput, prepared.file.TrafficLimit, prepared.file.AllNodes, prepared.file.ID)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return SubscribeFile{}, ErrSubscribeFileExists
		}
		return SubscribeFile{}, fmt.Errorf("update subscribe file: %w", err)
	}

	affected, err := res.RowsAffected()
	if err != nil {
		return SubscribeFile{}, fmt.Errorf("subscribe file update rows affected: %w", err)
	}
	if affected == 0 {
		return SubscribeFile{}, ErrSubscribeFileNotFound
	}

	return r.GetSubscribeFileByID(ctx, prepared.file.ID)
}

// ReorderSubscribeFiles updates sort_order for subscribe files based on the given ID order.
func (r *TrafficRepository) ReorderSubscribeFiles(ctx context.Context, ids []int64) error {
	if r == nil || r.db == nil {
		return errors.New("traffic repository not initialized")
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin reorder tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx, `UPDATE subscribe_files SET sort_order = ? WHERE id = ?`)
	if err != nil {
		return fmt.Errorf("prepare reorder stmt: %w", err)
	}
	defer stmt.Close()

	for i, id := range ids {
		if _, err := stmt.ExecContext(ctx, i, id); err != nil {
			return fmt.Errorf("update sort_order for id %d: %w", id, err)
		}
	}

	return tx.Commit()
}

// DeleteSubscribeFile removes a subscribe file record.
func (r *TrafficRepository) DeleteSubscribeFile(ctx context.Context, id int64) error {
	if r == nil || r.db == nil {
		return errors.New("traffic repository not initialized")
	}

	if id <= 0 {
		return errors.New("subscribe file id is required")
	}

	// Start a transaction to ensure both deletions succeed or fail together
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	// First, delete related user_subscriptions records
	_, err = tx.ExecContext(ctx, `DELETE FROM user_subscriptions WHERE subscription_id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete user subscriptions: %w", err)
	}

	// Then, delete the subscribe file
	res, err := tx.ExecContext(ctx, `DELETE FROM subscribe_files WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete subscribe file: %w", err)
	}

	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("subscribe file delete rows affected: %w", err)
	}
	if affected == 0 {
		return ErrSubscribeFileNotFound
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}

	return nil
}

// GetSubscribeFilesByTemplate 获取绑定了指定模板的所有订阅文件
// templateFilename 为模板文件名（如 "templates/my-template.yaml"）
func (r *TrafficRepository) GetSubscribeFilesByTemplate(ctx context.Context, templateFilename string) ([]SubscribeFile, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("traffic repository not initialized")
	}

	templateFilename = strings.TrimSpace(templateFilename)
	if templateFilename == "" {
		return nil, errors.New("template filename is required")
	}

	const query = `SELECT ` + subscribeFileSelectColumns + `
		FROM subscribe_files
		WHERE template_filename = ?
		ORDER BY sort_order ASC, created_at DESC`

	rows, err := r.db.QueryContext(ctx, query, templateFilename)
	if err != nil {
		return nil, fmt.Errorf("get subscribe files by template: %w", err)
	}
	defer rows.Close()

	return scanSubscribeFiles(rows, "iterate subscribe files")
}

// GetSubscribeFilesWithTemplate 获取所有绑定了模板的订阅文件
func (r *TrafficRepository) GetSubscribeFilesWithTemplate(ctx context.Context) ([]SubscribeFile, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("traffic repository not initialized")
	}

	const query = `SELECT ` + subscribeFileSelectColumns + `
		FROM subscribe_files
		WHERE template_filename IS NOT NULL AND template_filename != ''
		ORDER BY sort_order ASC, created_at DESC`

	rows, err := r.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("get subscribe files with template: %w", err)
	}
	defer rows.Close()

	return scanSubscribeFiles(rows, "iterate subscribe files with template")
}
