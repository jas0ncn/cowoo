import { TurnReasoningSchema, type EngineKind, type TurnReasoning } from '@cowoo/shared'
import { agentEngine } from './engine-registry.js'

export class UnsupportedReasoningError extends Error {
  constructor() {
    super('The selected model no longer supports this reasoning effort.')
  }
}

export function resolveTurnModel(
  engine: EngineKind,
  model: string | null,
  ...preferences: (TurnReasoning | null | undefined)[]
): { model: string | null; effort?: string } {
  return agentEngine(engine).resolveReasoning?.(model, preferences) ?? { model }
}

export function validateTurnReasoning(
  engine: EngineKind,
  model: string | null,
  preference: TurnReasoning | null | undefined
): void {
  if (preference && !resolveTurnModel(engine, model, preference).effort) {
    throw new UnsupportedReasoningError()
  }
}

export function readStoredReasoning(json: string | null): TurnReasoning | null {
  return json === null ? null : TurnReasoningSchema.parse(JSON.parse(json))
}
