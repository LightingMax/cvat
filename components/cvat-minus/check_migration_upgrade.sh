#!/bin/bash
# SPDX-License-Identifier: MIT
# Exercise existing migration histories on a new, isolated PostgreSQL database.
set -euo pipefail
db=minus_ci_migration
./minus exec -T cvat_db createdb -U root "$db"
manage() {
    ./minus exec -T -e "CVAT_POSTGRES_DBNAME=$db" cvat_server python manage.py "$@"
}
sql() {
    ./minus exec -T cvat_db psql -v ON_ERROR_STOP=1 -U root -d "$db" -Atc "$1"
}
# Upgrade the existing Minus histories and roll back the new upstream column.
manage migrate engine 0111_annotation_merge_submission
receipt_oid=$(sql "SELECT 'engine_annotationmergesubmission'::regclass::oid")
manage migrate engine 0112_merge_minus_calibration
sql 'SELECT intrinsic_matrix, extrinsic_matrix FROM engine_relatedfile LIMIT 0'
manage migrate engine 0113_merge_minus_issue_metadata
sql 'SELECT metadata FROM engine_issue LIMIT 0'
manage migrate engine 0111_relatedfile_calibration_matrices
manage migrate engine 0112_merge_minus_calibration
test "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = 'engine_issue' AND column_name = 'metadata'")" = 0
test "$(sql "SELECT 'engine_annotationmergesubmission'::regclass::oid")" = "$receipt_oid"
manage migrate engine 0113_merge_minus_issue_metadata
sql 'SELECT metadata FROM engine_issue LIMIT 0'

# Upgrade an upstream v2.86 schema that already has the issue column.
manage migrate engine 0110_rename_task_consensus_replicas_initial_replicas
test "$(sql "SELECT to_regclass('engine_annotationmergesubmission') IS NULL")" = t
manage migrate engine 0112_issue_metadata
manage migrate engine 0113_merge_minus_issue_metadata
sql 'SELECT digest FROM engine_annotationmergesubmission LIMIT 0'
sql 'SELECT metadata FROM engine_issue LIMIT 0'

# Upgrade an existing CVAT 2.84 growth schema and verify that the new fields roll back.
manage migrate growth 0001_initial
manage migrate growth 0002_whats_new_state
sql 'SELECT last_seen_release_notes_version, last_seen_announcements_date FROM growth_usergrowthdata LIMIT 0'
manage migrate growth 0001_initial
test "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = 'growth_usergrowthdata' AND column_name IN ('last_seen_release_notes_version', 'last_seen_announcements_date')")" = 0
manage migrate --noinput
manage migrate --check
