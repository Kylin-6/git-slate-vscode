import { expect, it } from 'vitest';
import type { Memento } from 'vscode';
import { ChangelistStateManager } from '../../src/state/changelist.js';

function workspace() {
  let state: unknown;
  return {
    get: () => state,
    update: async (_: string, data: unknown) => { state = structuredClone(data); },
  } as unknown as Memento;
}

it('isolates selections and delayed drafts, persists lists and leaves the default draft intact', () => {
  const storage = workspace();
  const m = new ChangelistStateManager(storage);
  m.reconcileSelection('r', ['a', 'b'], ['a', 'b', 'c']);
  m.setDraftMessage('r', 'original');
  const one = m.saveList('r', '  Fix  ');
  m.movePaths('r', ['a', 'c'], one);
  m.setDraftMessage('r', 'first');
  m.setAmend('r', true);
  const two = m.saveList('r', 'Docs');
  m.movePaths('r', ['c', 'c'], two);
  m.setDraftMessage('r', 'second');
  m.setDraftMessage('r', 'delayed', one);
  expect(m.getDraftMessage('r')).toBe('second');
  expect(m.getAmend('r')).toBe(false);
  expect(m.pathsInList('r', m.getSelectedPaths('r'), one)).toEqual(['a']);
  expect(m.pathsInList('r', ['a', 'b', 'c'], 'default')).toEqual(['b']);
  expect(m.getLists('other')).toEqual([]);
  expect(m.getLists('r')).toEqual([
    { id: one, name: 'Fix', paths: ['a'] }, { id: two, name: 'Docs', paths: ['c'] },
  ]);
  const restored = new ChangelistStateManager(storage);
  expect(restored.getActiveListId('r')).toBe(two);
  restored.activateList('r', one);
  expect(restored.getDraftMessage('r')).toBe('delayed');
  expect(restored.getAmend('r')).toBe(true);
  restored.setCommitMode('staged');
  expect(restored.getDraftMessage('r')).toBe('original');
  restored.setCommitMode('changelist');
  restored.removeList('r', one);
  restored.setDraftMessage('r', 'deleted', one);
  expect(restored.getDraftMessage('r')).toBe('original');
  expect(restored.pathsInList('r', ['a', 'b', 'c'], 'default')).toEqual(['a', 'b']);
  restored.reconcileSelection('r', ['a'], ['a']);
  expect(restored.getLists('r')[0].paths).toEqual([]);
  expect(restored.getSelectedPaths('r')).toEqual(['a']);
});

it('validates names, keeps list ids on rename and ignores stale moves', () => {
  const m = new ChangelistStateManager(workspace());
  const id = m.saveList('r', 'task');
  expect(() => m.saveList('r', ' task ')).toThrow();
  expect(() => m.saveList('r', '  ')).toThrow();
  expect(() => m.saveList('r', '默认列表')).toThrow();
  expect(m.saveList('r', 'task 2', id)).toBe(id);
  m.movePaths('r', ['a'], id);
  m.movePaths('r', ['a'], 'missing');
  expect(m.getLists('r')[0]).toEqual({ id, name: 'task 2', paths: ['a'] });
});

it('keeps split-file checkboxes independent when a task is completed or removed', () => {
  const storage = workspace();
  const state = new ChangelistStateManager(storage);
  state.reconcileSelection('r', ['a'], ['a']);
  const task = state.saveList('r', 'task');
  const fix = state.saveList('r', 'fix');
  const keys = ['first', 'second', 'third'];
  state.moveHunk('r', 'a', keys, 'first', 'default', task);
  state.moveHunk('r', 'a', keys, 'second', 'default', fix);
  state.togglePaths('r', ['a'], false);
  const m = new ChangelistStateManager(storage);
  expect(m.getSplitFiles('r')[0].hunks.map((h) => h.selected)).toEqual([true, false, true]);
  m.removeList('r', task);
  expect(m.pathsInList('r', ['a'], task)).toEqual([]);
  expect(m.pathsInList('r', ['a'], 'default')).toEqual(['a']);
  m.consumeHunks('r', ['a'], 'default');
  expect(m.getSplitFiles('r')).toEqual([]);
  expect(m.pathsInList('r', ['a'], fix)).toEqual(['a']);
  expect(m.getSelectedPaths('r')).toEqual([]);
});

it('creates a list for a hunk only after the hunk assignment has been validated', () => {
  const m = new ChangelistStateManager(workspace());
  m.reconcileSelection('r', ['a'], ['a']);
  const target = { name: 'task' };
  expect(() => m.moveHunk('r', 'a', ['x', 'x'], 'x', 'default', target)).toThrow('相同');
  expect(m.getLists('r')).toEqual([]);
  expect(m.getActiveListId('r')).toBe('default');
  m.moveHunk('r', 'a', ['x', 'y'], 'x', 'default', target);
  expect(m.getLists('r')[0].name).toBe('task');
  expect(m.pathsInList('r', ['a'], m.getActiveListId('r'))).toEqual(['a']);
});

it('selects a named default on open without changing drafts or path assignments', () => {
  const storage = workspace();
  const m = new ChangelistStateManager(storage);
  const id = m.saveList('r', 'Fix');
  m.movePaths('r', ['file'], id);
  m.setDraftMessage('r', 'work in progress');
  m.activateList('r', 'default');

  const reopened = new ChangelistStateManager(storage);
  reopened.applyDefaultList('Missing');
  expect(reopened.getActiveListId('r')).toBe('default');
  reopened.applyDefaultList('Fix');
  expect(reopened.getActiveListId('r')).toBe(id);
  expect(reopened.getDraftMessage('r')).toBe('work in progress');
  expect(reopened.getLists('r')[0].paths).toEqual(['file']);
  reopened.applyDefaultList('');
  expect(reopened.getActiveListId('r')).toBe(id);
  expect(reopened.getActiveListId('other')).toBe('default');
});
