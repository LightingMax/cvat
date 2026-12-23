# SPDX-License-Identifier: MIT

from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("engine", "0113_add_action_overlap_policy"),
        ("engine", "0113_fix_gt_validation_frame_indices"),
    ]
    operations = []
