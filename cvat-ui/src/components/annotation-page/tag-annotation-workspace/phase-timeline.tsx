// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import React, { useEffect, useRef, useState } from 'react';
import {
    DeleteOutlined, EyeInvisibleOutlined, EyeOutlined, MoreOutlined, PlayCircleOutlined, PauseCircleOutlined,
} from '@ant-design/icons';
import Button from 'antd/lib/button';
import Dropdown from 'antd/lib/dropdown';
import Slider from 'antd/lib/slider';

import CVATTooltip from 'components/common/cvat-tooltip';
import { Label } from 'cvat-core-wrapper';
import { ACTION_KEYS } from './phase-shortcuts';
import {
    ClipConflict, ClipEdit, draftEnd, DraftRange, PhaseClip, Range,
} from './phase-clips';
import {
    adjacentBoundaries, dragTarget, DragMode, Edge, SnapBoundaries,
} from './phase-drag';

export type { Edge } from './phase-drag';
export type Hover = { id: number; edge: Edge };

interface Props {
    labels: Label[];
    actionName(label: Label): string;
    phases: PhaseClip[];
    conflicts: ClipConflict[];
    activeConflict?: ClipConflict;
    drafts: ReadonlyMap<number, DraftRange>;
    startFrame: number;
    stopFrame: number;
    frame: number;
    playing: boolean;
    activeTrack: number | null;
    selectedID: number | null;
    slots: ReadonlyMap<number, number>;
    bindings: ReadonlyMap<number, string>;
    playbackShortcut: string;
    onEditShortcut(label: Label): void;
    onDeleteTrack(label: Label): void;
    hidden: ReadonlySet<number>;
    onActivate(id: number | null): void;
    onPlay(): void;
    onVisibility(id: number): void;
    onRecord(label: Label, position?: number): void;
    onDraftEnd(id: number, position: number): void;
    onSelect(phase: PhaseClip, boundary?: Edge): void;
    onSelectConflict(conflict: ClipConflict): void;
    onExtendToPlayhead(phase: PhaseClip): void;
    onChange(phase: PhaseClip, range: Range, seekTo: number, mode: ClipEdit): void;
    previewEdit?(phase: PhaseClip, range: Range, mode: ClipEdit): ReadonlyMap<number, Range>;
    onHover(hover: Hover | null): void;
    onSeek(frame: number): void;
}

interface Drag {
    phase: PhaseClip;
    mode: DragMode;
    pointer: number;
    track: Element;
    origin: number;
    width: number;
    boundaries: SnapBoundaries;
    preview: DragPreview | null;
}

interface DragPreview {
    clipID: number;
    labelID: number;
    requested: Range;
    changes: ReadonlyMap<number, Range>;
    edge: Edge;
    boundary: number;
    frame: number;
    cursorFrame: number | null;
    snap: number | null;
    alignLeft: boolean;
}

export default function PhaseTimeline(props: Props): JSX.Element {
    const {
        labels, phases, conflicts, activeConflict, drafts, startFrame, stopFrame, frame, playing,
        activeTrack, selectedID, slots, bindings, hidden,
        actionName, playbackShortcut, onEditShortcut, onDeleteTrack,
        onActivate, onPlay, onVisibility, onRecord, onDraftEnd, onSelect, onSelectConflict,
        onExtendToPlayhead, onChange, onHover, onSeek, previewEdit,
    } = props;
    const tracks = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const suppressClick = useRef(false);
    const firstClick = useRef<{ id: number; wasSelected: boolean; frame: number } | null>(null);
    const [preview, setPreview] = useState<DragPreview | null>(null);
    const [edgeHover, setEdgeHover] = useState<Hover | null>(null);
    const end = stopFrame + 1;
    const total = end - startFrame;
    const percent = (position: number): number => ((position - startFrame) / total) * 100;

    useEffect(() => {
        if (activeTrack === null) return;
        tracks.current?.querySelector(`[data-track-id="${activeTrack}"]`)?.scrollIntoView({ block: 'nearest' });
    }, [activeTrack]);

    function aimAt(hover: Hover | null): void {
        setEdgeHover((previous) => (previous?.id === hover?.id && previous?.edge === hover?.edge ? previous : hover));
        onHover(hover);
    }

    function pointAtEdge(event: React.PointerEvent<HTMLDivElement>, id: number): void {
        const rect = event.currentTarget.getBoundingClientRect();
        aimAt({ id, edge: event.clientX < rect.left + rect.width / 2 ? 'start' : 'end' });
    }

    function positionAt(element: Element, x: number): number {
        const rect = element.getBoundingClientRect();
        const fraction = (x - rect.left) / rect.width;
        return Math.min(stopFrame, Math.max(startFrame, startFrame + Math.floor(fraction * total)));
    }

    function style(range: Range): React.CSSProperties {
        return { left: `${percent(range.start)}%`, width: `${percent(range.stop) - percent(range.start)}%` };
    }

    function begin(event: React.PointerEvent, phase: PhaseClip, mode: Drag['mode']): void {
        if (event.button !== 0 || event.metaKey || drag.current) return;
        suppressClick.current = false;
        if (phase.locked) return;
        const track = event.currentTarget.closest('.cvat-action-phase-timeline');
        if (!track) return;
        const { width } = track.getBoundingClientRect();
        if (!width) return;
        const visible = new Set(labels.map(({ id }) => id));
        drag.current = {
            phase,
            mode,
            pointer: event.pointerId,
            track,
            origin: event.clientX,
            width,
            boundaries: adjacentBoundaries(phases.filter(({ label }) => visible.has(label.id)), phase),
            preview: null,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    function move(event: React.PointerEvent): void {
        const active = drag.current;
        if (!active || event.pointerId !== active.pointer) return;
        const pixels = event.clientX - active.origin;
        if (!active.preview && Math.abs(pixels) < 3) return;
        const pixelsPerFrame = active.width / total;
        const {
            range, edge, cursorBoundary, snap,
        } = dragTarget({
            phase: active.phase,
            mode: active.mode,
            bounds: { start: startFrame, stop: end },
            boundaries: active.boundaries,
            pixels,
            pixelsPerFrame,
            previousSnap: active.preview?.snap ?? null,
        });
        const changes = previewEdit?.(active.phase, range, active.mode) ?? new Map([[active.phase.id, range]]);
        const effective = changes.get(active.phase.id) ?? active.phase;
        const boundary = edge === 'start' ? effective.start : effective.stop;
        const frameOffset = edge === 'end' ? 1 : 0;
        active.preview = {
            clipID: active.phase.id,
            labelID: active.phase.label.id as number,
            requested: range,
            changes,
            edge,
            boundary,
            frame: boundary - frameOffset,
            cursorFrame: cursorBoundary !== boundary ? positionAt(active.track, event.clientX) : null,
            snap: snap === boundary ? snap : null,
            alignLeft: (end - boundary) * pixelsPerFrame < 120,
        };
        setPreview(active.preview);
    }

    function finish(event: React.PointerEvent): void {
        const active = drag.current;
        if (!active || event.pointerId !== active.pointer) return;
        drag.current = null;
        setPreview(null);
        if (!active.preview) return;
        suppressClick.current = true;
        firstClick.current = null;
        if (event.type !== 'pointerup') return;
        const { requested, changes } = active.preview;
        const effective = changes.get(active.phase.id) ?? active.phase;
        if (effective.start !== active.phase.start || effective.stop !== active.phase.stop) {
            onChange(active.phase, requested, active.mode === 'end' ? effective.stop - 1 : effective.start, active.mode);
        }
    }

    function pointerHandlers(phase: PhaseClip, mode: Drag['mode']): React.HTMLAttributes<HTMLElement> {
        return {
            onPointerDown: (event) => begin(event, phase, mode),
            onPointerMove: move,
            onPointerUp: finish,
            onPointerCancel: finish,
            onLostPointerCapture: finish,
        };
    }

    return (
        <div className='cvat-action-phase-tracks' aria-label='Action tracks' ref={tracks}>
            <div
                className='cvat-action-phase-track cvat-action-phase-playback'
                data-active={activeTrack === null}
            >
                <CVATTooltip title={`Playback track ${playbackShortcut} · Switch tracks [Tab / Shift+Tab]`}>
                    <Button
                        type='text'
                        size='small'
                        autoFocus
                        aria-label='Playback'
                        aria-pressed={activeTrack === null}
                        className='cvat-action-phase-track-label'
                        icon={playing ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                        onClick={() => onActivate(null)}
                        onDoubleClick={onPlay}
                    >
                        Playback
                    </Button>
                </CVATTooltip>
                <Slider
                    className='cvat-action-phase-seek'
                    min={startFrame}
                    max={Math.max(startFrame + 1, stopFrame)}
                    disabled={startFrame === stopFrame}
                    value={frame}
                    tooltip={{ formatter: (value) => `Frame ${value}` }}
                    onChange={(position) => {
                        onActivate(null);
                        onSeek(position);
                    }}
                />
            </div>
            {labels.map((label) => {
                const id = label.id as number;
                const name = actionName(label);
                const draft = drafts.get(id);
                const slot = slots.get(id);
                const binding = bindings.get(id);
                const draftStop = draft ? Math.max(draft.start, draftEnd(draft, frame)) + 1 : 0;
                const trackPhases = phases.filter((phase) => phase.label.id === id);
                const trackPreview = preview?.labelID === id ? preview : null;
                const showCursor = trackPreview && trackPreview.cursorFrame !== null &&
                    trackPreview.cursorFrame !== trackPreview.frame;
                return (
                    <div
                        className='cvat-action-phase-track'
                        key={id}
                        data-track-id={id}
                        data-hidden={hidden.has(id)}
                        data-active={activeTrack === id}
                        data-recording={!!draft}
                    >
                        <div className='cvat-action-phase-track-heading'>
                            <CVATTooltip title={name}>
                                <Button
                                    type='text'
                                    size='small'
                                    className='cvat-action-phase-track-label'
                                    aria-pressed={activeTrack === id}
                                    aria-label={`${name} action track`}
                                    onClick={() => onActivate(id)}
                                    onDoubleClick={() => onRecord(label)}
                                >
                                    <span className='cvat-action-phase-track-color' style={{ backgroundColor: label.color }} />
                                    {slot !== undefined && binding !== ACTION_KEYS[slot] && (
                                        <span className='cvat-action-phase-track-number'>{slot + 1}</span>
                                    )}
                                    <span className='cvat-action-phase-track-name'>{name}</span>
                                    {draft && <span className='cvat-action-phase-recording-dot' aria-label='Recording' />}
                                </Button>
                            </CVATTooltip>
                            {slot !== undefined && (
                                <CVATTooltip title={binding ? `Record track with ${binding}. Click to change the key.` : 'Assign a recording shortcut'}>
                                    <Button
                                        type='text'
                                        size='small'
                                        aria-label={`Change ${name} shortcut`}
                                        className='cvat-action-phase-track-shortcut'
                                        onClick={() => onEditShortcut(label)}
                                    >
                                        {binding || '—'}
                                    </Button>
                                </CVATTooltip>
                            )}
                            <CVATTooltip title={hidden.has(id) ? 'Show track' : 'Hide track'}>
                                <Button
                                    type='text'
                                    size='small'
                                    icon={hidden.has(id) ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                                    aria-label={`${hidden.has(id) ? 'Show' : 'Hide'} ${name} track`}
                                    onClick={() => onVisibility(id)}
                                />
                            </CVATTooltip>
                            <Dropdown
                                trigger={['click']}
                                menu={{
                                    items: [{
                                        key: 'delete',
                                        icon: <DeleteOutlined />,
                                        label: 'Delete track',
                                        danger: true,
                                    }],
                                    onClick: () => onDeleteTrack(label),
                                }}
                            >
                                <Button
                                    type='text'
                                    size='small'
                                    icon={<MoreOutlined />}
                                    aria-label={`Options for ${name}`}
                                />
                            </Dropdown>
                        </div>
                        <div
                            className='cvat-action-phase-timeline'
                            role='group'
                            aria-label={`${name} track`}
                        >
                            <button
                                type='button'
                                className='cvat-action-phase-track-background'
                                aria-label={`Select a frame on ${name}`}
                                onClick={(event) => {
                                    onActivate(id);
                                    if (event.detail) onSeek(positionAt(event.currentTarget, event.clientX));
                                }}
                                onDoubleClick={(event) => {
                                    onRecord(label, positionAt(event.currentTarget, event.clientX));
                                }}
                            />
                            {trackPhases.map((phase) => {
                                const chosen = phase.id === selectedID;
                                const hoveredEdge = edgeHover?.id === phase.id ? edgeHover.edge : null;
                                const range = preview?.changes.get(phase.id) ?? phase;
                                const title = `${name} · ${range.start}–${range.stop - 1}`;
                                return (
                                    <div
                                        key={phase.id}
                                        className='cvat-action-phase-clip'
                                        style={style(range)}
                                        onPointerEnter={(event) => pointAtEdge(event, phase.id)}
                                        onPointerMove={(event) => pointAtEdge(event, phase.id)}
                                        onPointerLeave={() => aimAt(null)}
                                        onDoubleClick={(event) => {
                                            if (event.metaKey) onExtendToPlayhead(phase);
                                        }}
                                    >
                                        <Button
                                            type='default'
                                            size='small'
                                            className='cvat-action-phase-segment'
                                            aria-pressed={chosen}
                                            title={title}
                                            onClick={(event) => {
                                                if (event.metaKey) {
                                                    firstClick.current = null;
                                                    return;
                                                }
                                                if (!event.detail || (event.detail === 1 && !suppressClick.current)) {
                                                    firstClick.current = { id: phase.id, wasSelected: chosen, frame };
                                                    onSelect(phase);
                                                }
                                            }}
                                            onDoubleClick={(event) => {
                                                if (event.metaKey) return;
                                                const first = firstClick.current;
                                                if (!suppressClick.current && first?.id === phase.id &&
                                                    first.wasSelected && first.frame !== phase.stop - 1) {
                                                    onSelect(phase, 'end');
                                                }
                                            }}
                                            style={{ backgroundColor: label.color, color: '#fff' }}
                                            {...pointerHandlers(phase, 'move')}
                                        >
                                            {name}
                                        </Button>
                                        {(chosen || hoveredEdge || preview?.clipID === phase.id) && !phase.locked &&
                                            (['start', 'end'] as const).map((edge) => (
                                                <button
                                                    key={edge}
                                                    type='button'
                                                    className={
                                                        `cvat-action-phase-handle cvat-action-phase-handle-${edge}`
                                                    }
                                                    aria-label={`Drag ${edge} of ${name}`}
                                                    data-edge-target={hoveredEdge === edge}
                                                    tabIndex={-1}
                                                    {...pointerHandlers(phase, edge)}
                                                />
                                            ))}
                                    </div>
                                );
                            })}
                            {!preview && conflicts.filter((conflict) => trackPhases.some(
                                ({ id: clipID }) => conflict.clipIDs.includes(clipID),
                            )).map((conflict) => (
                                <button
                                    key={conflict.start}
                                    type='button'
                                    className='cvat-action-phase-conflict'
                                    style={style(conflict)}
                                    data-start-frame={conflict.start}
                                    data-end-frame={conflict.stop - 1}
                                    aria-pressed={conflict === activeConflict}
                                    aria-label={
                                        `Review ${name} conflict, frames ${conflict.start}–${conflict.stop - 1}`
                                    }
                                    title={`Overlapping actions · ${conflict.start}–${conflict.stop - 1}`}
                                    onClick={() => onSelectConflict(conflict)}
                                />
                            ))}
                            {draft && (
                                <div
                                    className='cvat-action-phase-draft'
                                    data-end-frame={draftStop - 1}
                                    data-pending-end={
                                        draft.temporaryEnd !== undefined || draft.previewEnd !== undefined
                                    }
                                    style={{
                                        ...style({ start: draft.start, stop: draftStop }),
                                        backgroundColor: label.color ? `${label.color}48` : undefined,
                                    }}
                                >
                                    <Button
                                        type='text'
                                        size='small'
                                        className='cvat-action-phase-draft-body'
                                        aria-label={`Draft ${name}`}
                                        title={`${name} · ${draft.start}–${draftStop - 1} · Double-click to confirm`}
                                        onClick={(event) => {
                                            if (event.detail) onActivate(id);
                                            else onRecord(label, draftStop - 1);
                                        }}
                                        onDoubleClick={() => onRecord(label, draftStop - 1)}
                                    />
                                    <button
                                        type='button'
                                        className='cvat-action-phase-handle cvat-action-phase-handle-end'
                                        aria-label={`Drag recording end of ${name}`}
                                        onPointerDown={(event) => {
                                            event.currentTarget.setPointerCapture(event.pointerId);
                                        }}
                                        onPointerMove={(event) => {
                                            const handle = event.currentTarget;
                                            if (!handle.hasPointerCapture(event.pointerId) || !event.buttons) return;
                                            const track = event.currentTarget.closest('.cvat-action-phase-timeline');
                                            if (track) {
                                                const position = positionAt(track, event.clientX);
                                                onDraftEnd(id, Math.max(draft.start, position));
                                            }
                                        }}
                                        onDoubleClick={() => onRecord(label, draftStop - 1)}
                                    />
                                </div>
                            )}
                            {preview && (trackPreview || preview.snap !== null) && (
                                <span
                                    className={trackPreview && preview.snap !== null ?
                                        'cvat-action-phase-drag-guide cvat-action-phase-snap-guide' :
                                        'cvat-action-phase-drag-guide'}
                                    aria-hidden='true'
                                    data-boundary={preview.boundary}
                                    data-snapped={preview.snap !== null}
                                    style={{ left: `${percent(preview.boundary)}%` }}
                                />
                            )}
                            {trackPreview && (
                                <span
                                    className='cvat-action-phase-drag-frame'
                                    data-frame={trackPreview.frame}
                                    data-align-left={trackPreview.alignLeft}
                                    style={{ left: `${percent(trackPreview.boundary)}%` }}
                                >
                                    {`${trackPreview.edge === 'start' ? 'Start' : 'End'} ${trackPreview.frame}`}
                                    {showCursor && <small>{` · Cursor ${trackPreview.cursorFrame}`}</small>}
                                </span>
                            )}
                            <span className='cvat-action-phase-playhead' style={{ left: `${percent(frame + 0.5)}%` }} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
