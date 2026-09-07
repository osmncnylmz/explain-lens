import type { ParsedPlan, RawExplainResult, RawPlanNode } from '../types/plan'
import { buildPlan, PlanStructureError } from './model'

export interface PlanParseError {
  /** What is wrong, stated concretely. */
  message: string
  /** What to do about it. */
  hint?: string
  /** Extra context: the offending line, a JSON syntax location, and so on. */
  detail?: string
}

export type ParseResult =
  | { ok: true; plan: ParsedPlan }
  | { ok: false; error: PlanParseError }

const EXPLAIN_COMMAND = 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) <your query>'

/* -------------------------------------------------------------------------- */
/* input clean-up                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Removes the framing that psql's aligned output adds around a JSON plan:
 *
 * ```text
 *                QUERY PLAN
 * ------------------------------------------
 *  [                                       +
 *    {                                     +
 *  ...
 * (1 row)
 * ```
 *
 * The trailing `+` markers are only stripped when the psql frame is actually
 * detected, so a JSON string that legitimately ends in `+` survives a normal
 * paste untouched.
 */
export function stripPsqlFrame(input: string): string {
  const lines = input.split('\n')
  const firstIndex = lines.findIndex((line) => line.trim().length > 0)
  if (firstIndex === -1) return input

  const nonEmpty = lines.filter((line) => line.trim().length > 0)
  const first = nonEmpty[0]?.trim() ?? ''
  const last = nonEmpty[nonEmpty.length - 1]?.trim() ?? ''

  const hasHeader = /^"?QUERY PLAN"?$/i.test(first)
  const hasFooter = /^\(\d+ rows?\)$/.test(last)
  if (!hasHeader && !hasFooter) return input

  let out = lines.slice()
  if (hasHeader) {
    out = out.slice(firstIndex + 1)
    // psql draws a rule of dashes under the column header.
    const ruleIndex = out.findIndex((line) => line.trim().length > 0)
    if (ruleIndex !== -1 && /^-+$/.test(out[ruleIndex]?.trim() ?? '')) out = out.slice(ruleIndex + 1)
  }
  if (hasFooter) {
    const lastIndex = out.map((line) => line.trim().length > 0).lastIndexOf(true)
    if (lastIndex !== -1) out = out.slice(0, lastIndex)
  }
  return out.map((line) => line.replace(/\s*\+$/, '')).join('\n')
}

/** Strips a markdown code fence, which chat and issue-tracker pastes carry along. */
function stripCodeFence(input: string): string {
  const fenced = /^\s*```[a-zA-Z]*\n([\s\S]*?)\n?```\s*$/.exec(input)
  return fenced?.[1] ?? input
}

export function sanitizeInput(input: string): string {
  return stripPsqlFrame(stripCodeFence(input)).trim()
}

/* -------------------------------------------------------------------------- */
/* diagnosis of non-JSON input                                                 */
/* -------------------------------------------------------------------------- */

function looksLikeTextExplain(input: string): boolean {
  return /\(cost=\d/.test(input) || /^\s*->\s{2}/m.test(input)
}

function looksLikeYamlExplain(input: string): boolean {
  return /^\s*-?\s*Plan:\s*$/m.test(input) || /^\s*Node Type:\s*"/m.test(input)
}

function looksLikeXmlExplain(input: string): boolean {
  return /^\s*<explain\b/i.test(input) || /<Node-Type>/i.test(input)
}

/** Turns a `JSON.parse` failure into a message that points at the input. */
function describeJsonError(input: string, error: unknown): PlanParseError {
  const raw = error instanceof Error ? error.message : String(error)
  const position = /at position (\d+)/.exec(raw)
  let detail: string | undefined

  if (position) {
    const offset = Number(position[1])
    const before = input.slice(0, offset)
    const line = before.split('\n').length
    const column = offset - before.lastIndexOf('\n')
    const sourceLine = input.split('\n')[line - 1] ?? ''
    const trimmed = sourceLine.length > 120 ? sourceLine.slice(0, 117) + '...' : sourceLine
    detail = 'line ' + line + ', column ' + column + ': ' + trimmed.trim()
  }

  return {
    message: 'That is not valid JSON. ' + raw.replace(/^JSON\.parse: /, ''),
    hint:
      'Copy the whole result of ' +
      EXPLAIN_COMMAND +
      ' - including the outer square brackets - and nothing else.',
    ...(detail === undefined ? {} : { detail }),
  }
}

/* -------------------------------------------------------------------------- */
/* payload normalisation                                                       */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPlanNode(value: unknown): value is RawPlanNode {
  return isRecord(value) && typeof value['Node Type'] === 'string'
}

/** Names a JSON value the way an error message should refer to it. */
function describeValue(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a nested array'
  if (typeof value === 'string') return 'a string'
  if (typeof value === 'number') return 'the number ' + value
  if (typeof value === 'boolean') return String(value)
  return 'a ' + typeof value
}

/**
 * Accepts every shape a PostgreSQL JSON plan reaches a clipboard in:
 *
 * - `[{ "Plan": {...}, "Execution Time": 1.2 }]` - what the server emits;
 * - `{ "Plan": {...} }` - the same, unwrapped by a client library;
 * - `{ "QUERY PLAN": [{ "Plan": {...} }] }` - a driver that kept the column;
 * - `{ "Node Type": "Seq Scan", ... }` - just the plan node, which is what
 *   people paste when they drill into a UI and copy the subtree.
 */
export function normalizeExplainPayload(
  payload: unknown,
): { ok: true; result: RawExplainResult } | { ok: false; error: PlanParseError } {
  let candidate: unknown = payload

  if (isRecord(candidate) && 'QUERY PLAN' in candidate) candidate = candidate['QUERY PLAN']

  if (Array.isArray(candidate)) {
    if (candidate.length === 0) {
      return {
        ok: false,
        error: {
          message: 'The JSON is an empty array, so it contains no plan.',
          hint: 'Re-run ' + EXPLAIN_COMMAND + ' and copy the full output.',
        },
      }
    }
    candidate = candidate[0]
  }

  if (!isRecord(candidate)) {
    return {
      ok: false,
      error: {
        message: 'Expected a JSON object describing a plan, but found ' + describeValue(candidate) + '.',
        hint: 'Paste the output of ' + EXPLAIN_COMMAND + '.',
      },
    }
  }

  // A bare plan node, e.g. copied out of another visualiser.
  if (!('Plan' in candidate) && isPlanNode(candidate)) {
    return { ok: true, result: { Plan: candidate } }
  }

  const plan = candidate['Plan']
  if (plan === undefined) {
    const keys = Object.keys(candidate).slice(0, 6)
    return {
      ok: false,
      error: {
        message: 'The JSON has no "Plan" key, so it is not an EXPLAIN result.',
        hint:
          'Make sure the query ran with FORMAT JSON, and that you copied the ' +
          'plan rather than the query results.',
        detail:
          keys.length > 0
            ? 'top-level keys found: ' + keys.map((key) => '"' + key + '"').join(', ')
            : 'the object is empty',
      },
    }
  }

  if (!isPlanNode(plan)) {
    return {
      ok: false,
      error: {
        message: 'The "Plan" value is not a plan node - it has no "Node Type".',
        hint: 'This usually means the JSON was hand-edited or truncated mid-copy.',
      },
    }
  }

  return { ok: true, result: candidate as RawExplainResult }
}

/* -------------------------------------------------------------------------- */
/* entry point                                                                 */
/* -------------------------------------------------------------------------- */

export function parsePlanText(input: string): ParseResult {
  const cleaned = sanitizeInput(input)

  if (cleaned.length === 0) {
    return {
      ok: false,
      error: {
        message: 'Nothing to parse - the input is empty.',
        hint: 'Run ' + EXPLAIN_COMMAND + ' and paste the result here.',
      },
    }
  }

  if (cleaned[0] !== '[' && cleaned[0] !== '{') {
    if (looksLikeTextExplain(cleaned)) {
      return {
        ok: false,
        error: {
          message: 'This is text-format EXPLAIN output, which has no machine-readable timings.',
          hint: 'Re-run the query with FORMAT JSON: ' + EXPLAIN_COMMAND + '.',
        },
      }
    }
    if (looksLikeYamlExplain(cleaned)) {
      return {
        ok: false,
        error: {
          message: 'This looks like FORMAT YAML output.',
          hint: 'Re-run with FORMAT JSON: ' + EXPLAIN_COMMAND + '.',
        },
      }
    }
    if (looksLikeXmlExplain(cleaned)) {
      return {
        ok: false,
        error: {
          message: 'This looks like FORMAT XML output.',
          hint: 'Re-run with FORMAT JSON: ' + EXPLAIN_COMMAND + '.',
        },
      }
    }
    return {
      ok: false,
      error: {
        message: 'The input does not start with "[" or "{", so it is not a JSON plan.',
        hint: 'Paste the output of ' + EXPLAIN_COMMAND + '.',
        detail: 'input starts with: ' + JSON.stringify(cleaned.slice(0, 60)),
      },
    }
  }

  let payload: unknown
  try {
    payload = JSON.parse(cleaned)
  } catch (error) {
    return { ok: false, error: describeJsonError(cleaned, error) }
  }

  const normalized = normalizeExplainPayload(payload)
  if (!normalized.ok) return normalized

  try {
    return { ok: true, plan: buildPlan(normalized.result) }
  } catch (error) {
    // A malformed tree is the user's input being wrong, not a defect here, so
    // it gets a message that says what is wrong with the paste.
    if (error instanceof PlanStructureError) {
      return {
        ok: false,
        error: {
          message: 'The JSON parsed, but the plan tree is malformed.',
          hint:
            'This usually means the paste was truncated or hand-edited. Copy the whole result ' +
            'of ' +
            EXPLAIN_COMMAND +
            ' again.',
          detail: error.message,
        },
      }
    }
    return {
      ok: false,
      error: {
        message: 'The plan is structurally valid JSON but could not be interpreted.',
        hint: 'Please open an issue with the plan attached - this is a bug.',
        detail: error instanceof Error ? error.message : String(error),
      },
    }
  }
}
