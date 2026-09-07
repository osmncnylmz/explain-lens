import { useCallback, useEffect, useMemo, useState } from 'react'
import { parsePlanText, type PlanParseError } from './analysis/parse'
import { analyzePlan, findingsByNode as groupFindings } from './analysis/rules'
import { AppHeader } from './components/AppHeader'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'
import { HeatLegend } from './components/HeatLegend'
import { BarsIcon, TreeIcon } from './components/Icons'
import { NodeDetailPanel } from './components/NodeDetailPanel'
import { PlanInput } from './components/PlanInput'
import { PlanTree } from './components/PlanTree'
import { SamplePreamble } from './components/SamplePreamble'
import { SummaryBar } from './components/SummaryBar'
import { TimingView } from './components/TimingView'
import { useTheme } from './hooks/useTheme'
import type { SamplePlan } from './samples'
import type { ParsedPlan } from './types/plan'

type MainView = 'tree' | 'timing'
type SideTab = 'diagnostics' | 'node'

interface Loaded {
  plan: ParsedPlan
  sample: SamplePlan | null
}

function TabButton({
  active,
  onClick,
  children,
  controls,
  id,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  controls: string
  id: string
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={active}
      aria-controls={controls}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      className={
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium transition-colors ' +
        (active ? 'bg-surface text-ink shadow-card' : 'text-ink-muted hover:text-ink')
      }
    >
      {children}
    </button>
  )
}

export default function App() {
  const { preference, mode, setPreference } = useTheme()

  const [input, setInput] = useState('')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<PlanParseError | null>(null)
  const [busy, setBusy] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<MainView>('tree')
  const [sideTab, setSideTab] = useState<SideTab>('diagnostics')
  const [preambleOpen, setPreambleOpen] = useState(true)

  const findings = useMemo(
    () => (loaded === null ? [] : analyzePlan(loaded.plan)),
    [loaded],
  )
  const byNode = useMemo(() => groupFindings(findings), [findings])

  const load = useCallback((text: string, sample: SamplePlan | null) => {
    setBusy(true)
    setError(null)
    // Yield a frame so the progress bar paints before a large plan blocks the
    // main thread; parsing megabyte-scale plans is otherwise an invisible stall.
    setTimeout(() => {
      const result = parsePlanText(text)
      if (result.ok) {
        setLoaded({ plan: result.plan, sample })
        setSelectedId(null)
        setSideTab('diagnostics')
        setView('tree')
        setPreambleOpen(true)
      } else {
        setError(result.error)
        setLoaded(null)
      }
      setBusy(false)
    }, 0)
  }, [])

  const onSelectSample = useCallback(
    (sample: SamplePlan) => {
      const text = JSON.stringify(sample.payload)
      setInput(text)
      load(text, sample)
    },
    [load],
  )

  const onSelectNode = useCallback((nodeId: string) => {
    setSelectedId(nodeId)
    setSideTab('node')
  }, [])

  const reset = useCallback(() => {
    setLoaded(null)
    setError(null)
    setInput('')
    setSelectedId(null)
  }, [])

  // Escape clears the selection, which is the only modal-ish state here.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && selectedId !== null) {
        setSelectedId(null)
        setSideTab('diagnostics')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [selectedId])

  const selectedNode = selectedId === null ? null : (loaded?.plan.byId.get(selectedId) ?? null)

  return (
    <div className="flex min-h-dvh flex-col xl:h-dvh xl:overflow-hidden">
      <AppHeader
        hasPlan={loaded !== null}
        activeSampleId={loaded?.sample?.id ?? null}
        onSelectSample={onSelectSample}
        onReset={reset}
        preference={preference}
        onThemeChange={setPreference}
        busy={busy}
      />

      <span aria-live="polite" className="sr-only">
        {busy ? 'Analysing plan' : loaded ? 'Plan loaded, ' + findings.length + ' findings' : ''}
      </span>

      {loaded === null ? (
        <main className="flex-1">
          <PlanInput
            value={input}
            onChange={(value) => {
              setInput(value)
              setError(null)
            }}
            onSubmit={() => {
              load(input, null)
            }}
            onSelectSample={onSelectSample}
            onFileError={(message) => {
              setError({ message })
            }}
            error={error}
            busy={busy}
          />
        </main>
      ) : (
        <main className="mx-auto flex w-full max-w-[112rem] flex-1 flex-col gap-3 px-4 py-4 sm:px-6 xl:min-h-0 xl:overflow-hidden">
          {loaded.sample !== null && preambleOpen && (
            <SamplePreamble
              sample={loaded.sample}
              onDismiss={() => {
                setPreambleOpen(false)
              }}
            />
          )}

          <div className="shrink-0">
            <SummaryBar plan={loaded.plan} onSelectNode={onSelectNode} />
          </div>

          <div className="grid flex-1 gap-3 xl:min-h-0 xl:grid-cols-[minmax(0,1fr)_23rem]">
            <section className="flex h-[36rem] min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface xl:h-auto">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-2.5 py-2">
                <div
                  role="tablist"
                  aria-label="Plan views"
                  className="flex items-center gap-0.5 rounded-lg bg-surface-sunken p-0.5"
                >
                  <TabButton
                    id="tab-tree"
                    controls="panel-tree"
                    active={view === 'tree'}
                    onClick={() => {
                      setView('tree')
                    }}
                  >
                    <TreeIcon width={13} height={13} />
                    Plan tree
                  </TabButton>
                  <TabButton
                    id="tab-timing"
                    controls="panel-timing"
                    active={view === 'timing'}
                    onClick={() => {
                      setView('timing')
                    }}
                  >
                    <BarsIcon width={13} height={13} />
                    Timing
                  </TabButton>
                </div>
                {loaded.plan.hasTimings && <HeatLegend mode={mode} />}
              </div>

              {/* Both panels stay mounted so switching tabs does not throw away
                  the tree's expansion and focus state. */}
              <div
                role="tabpanel"
                id="panel-tree"
                aria-labelledby="tab-tree"
                hidden={view !== 'tree'}
                style={view === 'tree' ? undefined : { display: 'none' }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <PlanTree
                  plan={loaded.plan}
                  findingsByNode={byNode}
                  selectedId={selectedId}
                  onSelect={onSelectNode}
                  mode={mode}
                />
              </div>
              <div
                role="tabpanel"
                id="panel-timing"
                aria-labelledby="tab-timing"
                hidden={view !== 'timing'}
                style={view === 'timing' ? undefined : { display: 'none' }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <TimingView
                  plan={loaded.plan}
                  findingsByNode={byNode}
                  selectedId={selectedId}
                  onSelect={onSelectNode}
                  mode={mode}
                />
              </div>
            </section>

            <aside className="flex h-[32rem] min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface xl:h-auto">
              <div className="flex shrink-0 items-center gap-0.5 border-b border-line p-2">
                <div
                  role="tablist"
                  aria-label="Details"
                  className="flex items-center gap-0.5 rounded-lg bg-surface-sunken p-0.5"
                >
                  <TabButton
                    id="tab-diagnostics"
                    controls="panel-side"
                    active={sideTab === 'diagnostics'}
                    onClick={() => {
                      setSideTab('diagnostics')
                    }}
                  >
                    Diagnostics
                    <span
                      className={
                        'rounded-full px-1.5 text-2xs font-semibold tnum ' +
                        (findings.length === 0
                          ? 'bg-good-soft text-good'
                          : 'bg-critical-soft text-critical')
                      }
                    >
                      {findings.length}
                    </span>
                  </TabButton>
                  <TabButton
                    id="tab-node"
                    controls="panel-side"
                    active={sideTab === 'node'}
                    onClick={() => {
                      setSideTab('node')
                    }}
                  >
                    Node
                  </TabButton>
                </div>
              </div>

              <div
                role="tabpanel"
                id="panel-side"
                aria-labelledby={sideTab === 'diagnostics' ? 'tab-diagnostics' : 'tab-node'}
                className="flex min-h-0 flex-1 flex-col"
              >
                {sideTab === 'diagnostics' ? (
                  <DiagnosticsPanel
                    plan={loaded.plan}
                    findings={findings}
                    selectedNodeId={selectedId}
                    onSelectNode={onSelectNode}
                  />
                ) : selectedNode ? (
                  <NodeDetailPanel node={selectedNode} plan={loaded.plan} />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-8 text-center">
                    <p className="max-w-[16rem] text-sm text-ink-muted">
                      Select a node in the tree - by clicking it, or with the arrow keys - to see
                      every field the plan reported for it.
                    </p>
                  </div>
                )}
              </div>
            </aside>
          </div>
        </main>
      )}
    </div>
  )
}
