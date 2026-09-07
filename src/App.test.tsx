import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App'
import { SAMPLE_PLANS } from './samples'

async function loadSample(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(screen.getByRole('button', { name: new RegExp(title, 'i') }))
  return screen.findByRole('tree', { name: /query plan tree/i })
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

afterEach(() => {
  localStorage.clear()
})

describe('empty state', () => {
  it('explains what the app is for and how to get a plan', () => {
    render(<App />)
    expect(
      screen.getByRole('heading', { name: /read a postgresql query plan at a glance/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /capturing a plan/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/explain json/i)).toBeInTheDocument()
  })

  it('reports a specific error for input that is not a JSON plan', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText(/explain json/i), 'select 1;')
    await user.click(screen.getByRole('button', { name: /visualise plan/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/does not start with/i)
  })
})

describe('loading a sample plan', () => {
  it('renders the tree, the summary and the diagnostics', async () => {
    const user = userEvent.setup()
    render(<App />)
    const tree = await loadSample(user, 'Nested loop over an unindexed table')

    const items = within(tree).getAllByRole('treeitem')
    expect(items.length).toBeGreaterThan(2)
    expect(items[0]).toHaveAttribute('aria-level', '1')
    expect(within(tree).getAllByText('Nested Loop').length).toBeGreaterThan(0)

    const summary = screen.getByRole('region', { name: /plan summary/i })
    expect(within(summary).getByText('Execution')).toBeInTheDocument()
    expect(within(summary).getByText('Slowest node (self)')).toBeInTheDocument()
    expect(within(summary).getByText('Worst estimate')).toBeInTheDocument()

    // The bundled plan is the nested-loop blow-up, so that rule must fire.
    expect(await screen.findByText(/Nested Loop re-runs a Seq Scan/i)).toBeInTheDocument()
  })

  it('reports no findings for the healthy plan', async () => {
    const user = userEvent.setup()
    render(<App />)
    await loadSample(user, 'A plan with nothing wrong')
    expect(await screen.findByText(/nothing stands out/i)).toBeInTheDocument()
  })

  it('shows what the sample demonstrates', async () => {
    const user = userEvent.setup()
    render(<App />)
    await loadSample(user, 'Sort spilling to disk')
    expect(screen.getByText('sample plan')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /show the query/i }))
    expect(screen.getByText(/order by oi\.sku/i)).toBeInTheDocument()
  })
})

describe('every bundled sample', () => {
  it.each(SAMPLE_PLANS.map((sample) => [sample.title]))(
    'renders "%s" and opens each of its nodes',
    async (title) => {
      const user = userEvent.setup()
      render(<App />)
      const tree = await loadSample(user, title)

      // Walking every node exercises the detail panel against CTE, InitPlan
      // and never-executed shapes as well as ordinary scans.
      for (const item of within(tree).getAllByRole('treeitem')) {
        await user.click(item)
        expect(screen.getByText('Rows')).toBeInTheDocument()
      }
    },
  )
})

describe('loading a plan from a file', () => {
  it('reads a dropped-in .json file and analyses it', async () => {
    const user = userEvent.setup()
    render(<App />)

    const payload = JSON.stringify(SAMPLE_PLANS[2]!.payload)
    const file = new File([payload], 'plan.json', { type: 'application/json' })
    await user.upload(screen.getByLabelText(/plan json file/i), file)

    await waitFor(() => {
      expect(screen.getByLabelText(/explain json/i)).toHaveValue(payload)
    })
    await user.click(screen.getByRole('button', { name: /visualise plan/i }))
    expect(await screen.findByRole('tree', { name: /query plan tree/i })).toBeInTheDocument()
  })
})

describe('node detail panel', () => {
  it('opens when a node is clicked and shows how its self time was computed', async () => {
    const user = userEvent.setup()
    render(<App />)
    const tree = await loadSample(user, 'Nested loop over an unindexed table')

    // The Node tab starts empty until something is selected.
    await user.click(screen.getByRole('tab', { name: /^node$/i }))
    expect(screen.getByText(/select a node in the tree/i)).toBeInTheDocument()

    const [root] = within(tree).getAllByRole('treeitem')
    await user.click(root!)

    expect(await screen.findByText('Self time')).toBeInTheDocument()
    expect(screen.getByText('Subtree time')).toBeInTheDocument()
    expect(screen.getByText('= self')).toBeInTheDocument()
    expect(screen.getByText(/Actual \(total\)/i)).toBeInTheDocument()
    expect(root).toHaveAttribute('aria-selected', 'true')
  })

  it('selects the node a finding points at', async () => {
    const user = userEvent.setup()
    render(<App />)
    await loadSample(user, 'Sort spilling to disk')

    const links = await screen.findAllByRole('button', { name: /show Sort in the tree/i })
    await user.click(links[0]!)
    expect(await screen.findByText('Subtree time')).toBeInTheDocument()
  })
})

describe('keyboard navigation', () => {
  it('moves through the tree with the arrow keys', async () => {
    const user = userEvent.setup()
    render(<App />)
    const tree = await loadSample(user, 'Nested loop over an unindexed table')
    const items = within(tree).getAllByRole('treeitem')

    items[0]!.focus()
    expect(document.activeElement).toBe(items[0])

    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(items[1])

    await user.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(items[0])

    // Left collapses the root, so its children leave the tree entirely.
    await user.keyboard('{ArrowLeft}')
    expect(items[0]).toHaveAttribute('aria-expanded', 'false')
    expect(within(tree).getAllByRole('treeitem')).toHaveLength(1)

    await user.keyboard('{ArrowRight}')
    expect(items[0]).toHaveAttribute('aria-expanded', 'true')

    await user.keyboard('{Enter}')
    expect(await screen.findByText('Self time')).toBeInTheDocument()
  })
})

describe('views', () => {
  it('switches to the timing breakdown', async () => {
    const user = userEvent.setup()
    render(<App />)
    await loadSample(user, 'Sort spilling to disk')

    await user.click(screen.getByRole('tab', { name: /timing/i }))
    const panel = screen.getByRole('tabpanel', { name: /timing/i })
    expect(within(panel).getByText(/self time per node/i)).toBeInTheDocument()
    expect(within(panel).getAllByRole('button').length).toBeGreaterThan(1)
  })
})

describe('theme', () => {
  it('applies the choice to the document and remembers it', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('radio', { name: /dark theme/i }))
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('dark')
    })
    expect(localStorage.getItem('explain-lens:theme')).toBe('dark')

    await user.click(screen.getByRole('radio', { name: /system theme/i }))
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('light')
    })
    // "System" means no stored preference at all.
    expect(localStorage.getItem('explain-lens:theme')).toBeNull()
  })
})
