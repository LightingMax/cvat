#!/bin/bash
# SPDX-License-Identifier: MIT
# Exercise both existing migration histories on a new, isolated PostgreSQL database.
set -euo pipefail
db=minus_ci_migration
./minus exec -T cvat_db createdb -U root "$db"
manage() {
    ./minus exec -T -e "CVAT_POSTGRES_DBNAME=$db" cvat_server python manage.py "$@"
}
sql() {
    ./minus exec -T cvat_db psql -v ON_ERROR_STOP=1 -U root -d "$db" -Atc "$1"
}
manage migrate engine 0113_add_action_overlap_policy
receipt_oid=$(sql "SELECT 'engine_annotationmergesubmission'::regclass::oid")
manage migrate engine 0114_merge_minus_gt_validation
test "$(sql "SELECT 'engine_annotationmergesubmission'::regclass::oid")" = "$receipt_oid"
sql 'SELECT intrinsic_matrix, extrinsic_matrix FROM engine_relatedfile LIMIT 0'
sql 'SELECT digest FROM engine_annotationmergesubmission LIMIT 0'
sql 'SELECT metadata FROM engine_issue LIMIT 0'

policy_columns="SELECT attrelid::regclass, attnum FROM pg_attribute
WHERE attrelid IN ('engine_project'::regclass, 'engine_task'::regclass)
AND attname = 'allow_action_overlaps' AND NOT attisdropped ORDER BY attrelid"
columns=$(sql "$policy_columns")
test "$(printf '%s\n' "$columns" | wc -l)" -eq 2
manage migrate engine 0111_relatedfile_calibration_matrices
test "$(sql "SELECT count(*) FROM information_schema.columns
WHERE table_name = 'engine_issue' AND column_name = 'metadata'")" = 0
test "$(sql "SELECT count(*) FROM django_migrations WHERE app = 'engine'
AND name IN ('0112_issue_metadata', '0113_fix_gt_validation_frame_indices')")" = 0
test "$(sql "$policy_columns")" = "$columns"
manage migrate engine 0113_add_action_overlap_policy
manage migrate engine 0114_merge_minus_gt_validation
test "$(sql "$policy_columns")" = "$columns"
test "$(sql "SELECT 'engine_annotationmergesubmission'::regclass::oid")" = "$receipt_oid"
sql 'SELECT metadata FROM engine_issue LIMIT 0'

# Recreate the earlier Single Action schema and migration record on a separate database.
db=minus_ci_legacy_policy
./minus exec -T cvat_db createdb -U root "$db"
manage migrate engine 0111_annotation_merge_submission
sql "
ALTER TABLE engine_project ADD COLUMN allow_action_overlaps boolean NOT NULL DEFAULT true;
ALTER TABLE engine_task ADD COLUMN allow_action_overlaps boolean NOT NULL DEFAULT true;
INSERT INTO django_migrations (app, name, applied)
VALUES ('engine', '0112_add_action_overlap_policy', now());"
manage shell --command '
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

apps = MigrationExecutor(connection).loader.project_state(
    [("engine", "0111_annotation_merge_submission")]
).apps
project = apps.get_model("engine", "Project").objects.create(name="Legacy policy project")
apps.get_model("engine", "Task").objects.create(name="Legacy policy task", project=project)
'
sql "UPDATE engine_project SET allow_action_overlaps = false;
UPDATE engine_task SET allow_action_overlaps = false;"
columns=$(sql "$policy_columns")
policy_values="SELECT allow_action_overlaps FROM engine_project
UNION ALL SELECT allow_action_overlaps FROM engine_task"
expected_values=$(printf 'f\nf')
test "$(sql "$policy_values")" = "$expected_values"
manage migrate engine 0114_merge_minus_gt_validation
manage migrate engine 0112_merge_minus_calibration
manage migrate engine 0114_merge_minus_gt_validation
test "$(sql "$policy_columns")" = "$columns"
test "$(sql "$policy_values")" = "$expected_values"
