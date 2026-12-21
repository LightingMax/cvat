// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    clipConflicts, mergeClips, planSingleActionEdit, planSingleActionRecording, subtractRange,
} from '../../cvat-ui/src/components/annotation-page/tag-annotation-workspace/phase-clips.ts';

function clip(id, start, stop, labelID = id, locked = false) {
    return {
        id, label: { id: labelID }, start, stop, locked, members: [],
    };
}

test('finds the exact intersection using inclusive frame numbers in the video timeline', () => {
    const clips = [clip(1, 1760, 1779), clip(2, 1768, 1790), clip(3, 1790, 1810)];
    assert.deepEqual(clipConflicts(clips), [
        { start: 1768, stop: 1779, clipIDs: [1, 2] },
    ]);
});

test('partitions a triple overlap and clearing one slice preserves all outside portions', () => {
    const outer = clip(1, 1760, 1790);
    const inside = clip(2, 1768, 1779);
    const middle = clip(3, 1775, 1777);
    const [left, triple, right] = clipConflicts([outer, inside, middle]);
    assert.deepEqual([left, triple, right], [
        { start: 1768, stop: 1775, clipIDs: [1, 2] },
        { start: 1775, stop: 1777, clipIDs: [1, 2, 3] },
        { start: 1777, stop: 1779, clipIDs: [1, 2] },
    ]);
    const residual = subtractRange(outer, triple);
    assert.deepEqual(residual, [{ start: 1760, stop: 1775 }, { start: 1777, stop: 1790 }]);
    assert.deepEqual(subtractRange(middle, triple), []);
    assert.deepEqual(clipConflicts([
        ...residual.map(({ start, stop }, index) => clip(index ? 4 : 1, start, stop)),
        inside,
        middle,
    ]), [
        left,
        { start: 1775, stop: 1777, clipIDs: [2, 3] },
        { start: 1777, stop: 1779, clipIDs: [2, 4] },
    ]);
});

test('repeated intervals in one action track do not create a conflict', () => {
    const intervals = [
        { clientID: 1, start: 10, stop: 30, label: { id: 1 } },
        { clientID: 2, start: 20, stop: 40, label: { id: 1 } },
    ];
    assert.deepEqual(clipConflicts(mergeClips(intervals, 100)), []);
});

test('a recording claims only its frames and leaves other conflict ranges unchanged', () => {
    const clips = [
        clip(1, 1768, 1779), clip(2, 1782, 1790, 2),
        clip(3, 1850, 1875), clip(4, 1860, 1880),
    ];
    assert.deepEqual(
        planSingleActionRecording(clips, 2, { start: 1775, stop: 1784 }),
        new Map([[1, [{ start: 1768, stop: 1775 }]]]),
    );
    assert.deepEqual(
        planSingleActionRecording(clips, 2, { start: 1775, stop: 1777 }),
        new Map([[1, [{ start: 1768, stop: 1775 }, { start: 1777, stop: 1779 }]]]),
    );
    assert.equal(
        planSingleActionRecording([clip(1, 1768, 1779, 1, true)], 2, { start: 1775, stop: 1777 }),
        null,
    );
});

test('resize and move still adjust neighbors without rewriting an unrelated conflict', () => {
    const clips = [clip(1, 10, 20), clip(2, 25, 35), clip(3, 70, 85), clip(4, 75, 95)];
    const bounds = { start: 0, stop: 100 };
    assert.deepEqual(
        planSingleActionEdit(clips, clips[0], { start: 10, stop: 27 }, 'end', bounds),
        new Map([[1, { start: 10, stop: 27 }], [2, { start: 27, stop: 35 }]]),
    );
    assert.deepEqual(
        planSingleActionEdit(clips, clips[0], { start: 20, stop: 30 }, 'move', bounds),
        new Map([[1, { start: 20, stop: 30 }], [2, { start: 30, stop: 40 }]]),
    );
    assert.deepEqual(
        planSingleActionEdit(clips, clips[1], { start: 67, stop: 77 }, 'move', bounds),
        new Map([[2, { start: 60, stop: 70 }]]),
    );
});
