// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import type { PhaseClip, Range } from './phase-clips';

export type Edge = 'start' | 'end';
export type DragMode = Edge | 'move';
export type SnapBoundaries = Record<Edge, number | null>;

const SNAP_DISTANCE = 6;
const RELEASE_DISTANCE = 10;

export function adjacentBoundaries(clips: PhaseClip[], phase: PhaseClip): SnapBoundaries {
    const boundaries: SnapBoundaries = { start: null, end: null };
    for (const clip of clips) {
        if (clip.id === phase.id) continue;
        if (clip.stop <= phase.start && (boundaries.start === null || clip.stop > boundaries.start)) {
            boundaries.start = clip.stop;
        }
        if (clip.start >= phase.stop && (boundaries.end === null || clip.start < boundaries.end)) {
            boundaries.end = clip.start;
        }
    }
    return boundaries;
}

interface DragTarget {
    range: Range;
    edge: Edge;
    cursorBoundary: number;
    snap: number | null;
}

interface DragInput {
    phase: Range;
    mode: DragMode;
    bounds: Range;
    boundaries: SnapBoundaries;
    pixels: number;
    pixelsPerFrame: number;
    previousSnap: number | null;
}

export function dragTarget(input: DragInput): DragTarget {
    const {
        phase, mode, bounds, boundaries, pixels, pixelsPerFrame, previousSnap,
    } = input;
    const movingEdge = pixels < 0 ? 'start' : 'end';
    const edge = mode === 'move' ? movingEdge : mode;
    const originalBoundary = edge === 'start' ? phase.start : phase.stop;
    const cursorBoundary = originalBoundary + Math.round(pixels / pixelsPerFrame);
    const target = boundaries[edge];

    let snap = null;
    if (target !== null) {
        const distance = Math.abs((target - originalBoundary) * pixelsPerFrame - pixels);
        const held = target === previousSnap;
        const towardNeighbor = edge === 'start' ? pixels < 0 : pixels > 0;
        if ((held || towardNeighbor) && distance <= (held ? RELEASE_DISTANCE : SNAP_DISTANCE)) snap = target;
    }
    const boundary = snap ?? cursorBoundary;

    const duration = phase.stop - phase.start;
    let range: Range;
    if (mode === 'move') {
        const requestedStart = edge === 'start' ? boundary : boundary - duration;
        const start = Math.min(bounds.stop - duration, Math.max(bounds.start, requestedStart));
        range = { start, stop: start + duration };
    } else if (edge === 'start') {
        range = { start: Math.min(phase.stop - 1, Math.max(bounds.start, boundary)), stop: phase.stop };
    } else {
        range = { start: phase.start, stop: Math.max(phase.start + 1, Math.min(bounds.stop, boundary)) };
    }

    const effectiveBoundary = edge === 'start' ? range.start : range.stop;
    return {
        range,
        edge,
        cursorBoundary,
        snap: snap === effectiveBoundary ? snap : null,
    };
}
