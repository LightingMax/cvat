// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import React, { useState } from 'react';
import Select from 'antd/lib/select';
import Space from 'antd/lib/space';

interface Props {
    allowOverlaps: boolean;
    onChange(allowOverlaps: boolean): Promise<unknown>;
}

export default function ActionOverlapPolicy({ allowOverlaps, onChange }: Props): JSX.Element {
    const [saving, setSaving] = useState(false);

    const update = async (value: string): Promise<void> => {
        setSaving(true);
        try {
            await onChange(value === 'allow');
        } catch {
            // The resource update action surfaces errors and leaves the saved value intact.
        } finally {
            setSaving(false);
        }
    };

    return (
        <Space>
            <span>Action overlaps</span>
            <Select
                aria-label='Action overlaps'
                value={allowOverlaps ? 'allow' : 'single'}
                onChange={update}
                disabled={saving}
                options={[
                    { value: 'allow', label: 'Allow overlaps' },
                    { value: 'single', label: 'Single action' },
                ]}
            />
        </Space>
    );
}
