import { describe, expect, it } from 'vitest';

import {
  analysisStateMachine,
  ingestionStateMachine,
  InvalidStateTransitionError,
  jobStateMachine,
  uploadStateMachine,
} from './state-machines.js';

describe('state machines', () => {
  it('allows idempotent transitions', () => {
    expect(uploadStateMachine.canTransition('UPLOADING', 'UPLOADING')).toBe(true);
    expect(analysisStateMachine.canTransition('COMPLETED', 'COMPLETED')).toBe(true);
  });

  it('allows the successful upload path', () => {
    expect(uploadStateMachine.canTransition('CREATED', 'UPLOADING')).toBe(true);
    expect(uploadStateMachine.canTransition('UPLOADING', 'VERIFYING')).toBe(true);
    expect(uploadStateMachine.canTransition('VERIFYING', 'COMPLETED')).toBe(true);
  });

  it('rejects skipping ingestion stages', () => {
    expect(() => ingestionStateMachine.assertTransition('PENDING', 'COMPLETED')).toThrow(
      InvalidStateTransitionError,
    );
  });

  it('keeps terminal analysis states terminal', () => {
    expect(analysisStateMachine.canTransition('COMPLETED', 'RUNNING')).toBe(false);
    expect(analysisStateMachine.canTransition('FAILED', 'QUEUED')).toBe(false);
    expect(analysisStateMachine.canTransition('CANCELED', 'RUNNING')).toBe(false);
  });

  it('requires a retrying job to be requeued before running', () => {
    expect(jobStateMachine.canTransition('RUNNING', 'RETRYING')).toBe(true);
    expect(jobStateMachine.canTransition('RETRYING', 'QUEUED')).toBe(true);
    expect(jobStateMachine.canTransition('RETRYING', 'RUNNING')).toBe(false);
  });
});
