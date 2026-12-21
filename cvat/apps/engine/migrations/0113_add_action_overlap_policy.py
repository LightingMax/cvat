# Copyright (C) CVAT.ai Corporation
#
# SPDX-License-Identifier: MIT

from django.db import migrations, models


class AdoptActionOverlapField(migrations.AddField):
    def database_forwards(self, app_label, schema_editor, from_state, to_state):
        model = to_state.apps.get_model(app_label, self.model_name)
        if not self.allow_migrate_model(schema_editor.connection.alias, model):
            return

        column = model._meta.get_field(self.name).column
        with schema_editor.connection.cursor() as cursor:
            table_columns = schema_editor.connection.introspection.get_table_description(
                cursor, model._meta.db_table
            )
        # Earlier 8081 deployments shipped the same columns under a different 0112.
        if not any(field.name == column for field in table_columns):
            super().database_forwards(app_label, schema_editor, from_state, to_state)

    def database_backwards(self, app_label, schema_editor, from_state, to_state):
        # Keep the column and its data when rolling back to either migration history.
        pass


class Migration(migrations.Migration):
    dependencies = [("engine", "0112_merge_minus_calibration")]

    operations = [
        AdoptActionOverlapField(
            model_name="project",
            name="allow_action_overlaps",
            field=models.BooleanField(default=True, db_default=True),
        ),
        AdoptActionOverlapField(
            model_name="task",
            name="allow_action_overlaps",
            field=models.BooleanField(default=True, db_default=True),
        ),
    ]
