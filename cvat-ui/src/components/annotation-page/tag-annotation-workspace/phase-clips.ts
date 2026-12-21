// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import type { AudioIntervalState, Label } from 'cvat-core-wrapper';

export type Range = { start: number; stop: number };
export type DraftRange = { start: number; temporaryEnd?: number; previewEnd?: number };

export function draftEnd(draft: DraftRange, frame: number): number {
    return draft.previewEnd ?? draft.temporaryEnd ?? frame;
}
export type PhaseClip = Range & {
    id: number;
    label: Label;
    members: AudioIntervalState[];
    locked: boolean;
};

export function mergeClips(intervals: AudioIntervalState[], end: number): PhaseClip[] {
    const lastByLabel = new Map<number, PhaseClip>();
    const clips: PhaseClip[] = [];
    for (const interval of [...intervals].sort((a, b) => a.start - b.start)) {
        const labelID = interval.label.id as number;
        const stop = interval.stop ?? end;
        const last = lastByLabel.get(labelID);
        if (last && last.stop >= interval.start) {
            last.stop = Math.max(last.stop, stop);
            last.members.push(interval);
            last.locked ||= interval.lock;
        } else {
            const clip = {
                id: interval.clientID as number,
                label: interval.label,
                start: interval.start,
                stop,
                members: [interval],
                locked: interval.lock,
            };
            lastByLabel.set(labelID, clip);
            clips.push(clip);
        }
    }
    return clips;
}

export type ClipEdit = 'start' | 'end' | 'move' | 'range';
export type ClipConflict = Range & { clipIDs: number[] };

export function clipConflicts(clips: PhaseClip[]): ClipConflict[] {
    type Boundary = { starts: number[]; stops: number[] };
    const boundaries = new Map<number, Boundary>();

    function at(frame: number): Boundary {
        if (!boundaries.has(frame)) boundaries.set(frame, { starts: [], stops: [] });
        return boundaries.get(frame) as Boundary;
    }

    for (const { id, start, stop } of clips) {
        if (start < stop) {
            at(start).starts.push(id);
            at(stop).stops.push(id);
        }
    }

    const conflicts: ClipConflict[] = [];
    const active = new Set<number>();
    let previous: number | undefined;
    for (const [frame, { starts, stops }] of [...boundaries].sort(([a], [b]) => a - b)) {
        if (previous !== undefined && active.size > 1) {
            conflicts.push({ start: previous, stop: frame, clipIDs: [...active].sort((a, b) => a - b) });
        }
        stops.forEach((id) => active.delete(id));
        starts.forEach((id) => active.add(id));
        previous = frame;
    }

    return conflicts;
}

export function subtractRange(range: Range, removed: Range): Range[] {
    if (removed.stop <= range.start || range.stop <= removed.start || removed.stop <= removed.start) {
        return [range];
    }

    const residual: Range[] = [];
    if (range.start < removed.start) residual.push({ start: range.start, stop: removed.start });
    if (removed.stop < range.stop) residual.push({ start: removed.stop, stop: range.stop });
    return residual;
}

export function planSingleActionRecording(
    clips: PhaseClip[], targetLabelID: number, range: Range,
): Map<number, Range[]> | null {
    const changes = new Map<number, Range[]>();
    for (const clip of clips) {
        if (clip.label.id !== targetLabelID && clip.start < range.stop && range.start < clip.stop) {
            if (clip.locked) return null;
            changes.set(clip.id, subtractRange(clip, range));
        }
    }
    return changes;
}

function firstClipConflict(clips: PhaseClip[]): number | null {
    let stop = -1;
    for (const clip of clips) {
        if (clip.start < stop) return clip.start;
        stop = clip.stop;
    }
    return null;
}

function preservesExistingConflicts(
    clips: PhaseClip[], changes: Map<number, Range>, bounds: Range,
): boolean {
    for (const clip of clips) {
        const next = changes.get(clip.id);
        if (!next) continue;
        if (next.start < bounds.start || next.stop > bounds.stop || next.start >= next.stop) return false;

        for (const other of clips) {
            if (other.id === clip.id) continue;
            const otherNext = changes.get(other.id) ?? other;
            const start = Math.max(next.start, otherNext.start);
            const stop = Math.min(next.stop, otherNext.stop);
            if (start < stop && (start < Math.max(clip.start, other.start) || stop > Math.min(clip.stop, other.stop))) {
                return false;
            }
        }
    }
    return true;
}

export function planSingleActionEdit(
    clips: PhaseClip[],
    phase: PhaseClip,
    requested: Range,
    mode: ClipEdit,
    bounds: Range,
): Map<number, Range> {
    const index = clips.findIndex(({ id }) => id === phase.id);
    const changes = new Map<number, Range>();
    function set(clip: PhaseClip, start: number, stop: number): void {
        if (start !== clip.start || stop !== clip.stop) changes.set(clip.id, { start, stop });
    }

    if (index === -1 || phase.locked) return changes;
    const hadConflicts = firstClipConflict(clips) !== null;

    if (mode === 'move') {
        const requestedDelta = requested.start - phase.start;
        if (!requestedDelta) return changes;
        const left = requestedDelta < 0;
        const step = left ? -1 : 1;
        let limit = left ? bounds.start : bounds.stop;
        let occupied = 0;
        // Keep other unresolved clips stationary while moving a neighboring clip.
        const conflictIDs = new Set(hadConflicts ? clipConflicts(clips).flatMap(({ clipIDs }) => clipIDs) : []);
        for (let i = index + step; clips[i]; i += step) {
            const clip = clips[i];
            if (clip.locked || conflictIDs.has(clip.id)) {
                limit = left ? clip.stop : clip.start;
                break;
            }
            occupied += clip.stop - clip.start;
        }

        const delta = left ?
            Math.min(0, Math.max(requestedDelta, limit + occupied - phase.start)) :
            Math.max(0, Math.min(requestedDelta, limit - occupied - phase.stop));
        if (!delta) return changes;
        set(phase, phase.start + delta, phase.stop + delta);
        let edge = (left ? phase.start : phase.stop) + delta;
        for (let i = index + step; clips[i]; i += step) {
            const clip = clips[i];
            if (clip.locked || conflictIDs.has(clip.id)) break;
            const shift = edge - (left ? clip.stop : clip.start);
            if (left ? shift >= 0 : shift <= 0) break;
            set(clip, clip.start + shift, clip.stop + shift);
            edge = (left ? clip.start : clip.stop) + shift;
        }
        return !hadConflicts || preservesExistingConflicts(clips, changes, bounds) ? changes : new Map();
    }

    const previous = clips[index - 1];
    const next = clips[index + 1];
    const leftLocked = previous?.locked && previous.stop === phase.start;
    const rightLocked = next?.locked && next.start === phase.stop;
    const earliest = previous ? previous.start + 1 : bounds.start;
    const latest = next ? next.stop - 1 : bounds.stop;
    const previousLimit = previous?.locked ? previous.stop : earliest;
    const nextLimit = next?.locked ? next.start : latest;
    const start = mode === 'end' || leftLocked ? phase.start :
        Math.max(previousLimit, Math.min(requested.start, (mode === 'start' ? phase.stop : nextLimit) - 1));
    const stop = mode === 'start' || rightLocked ? phase.stop :
        Math.max(start + 1, Math.min(requested.stop, nextLimit));

    set(phase, start, stop);
    if (previous && !previous.locked && (previous.stop === phase.start || previous.stop > start)) {
        set(previous, previous.start, start);
    }
    if (next && !next.locked && (next.start === phase.stop || next.start < stop)) {
        set(next, stop, next.stop);
    }
    return !hadConflicts || preservesExistingConflicts(clips, changes, bounds) ? changes : new Map();
}
