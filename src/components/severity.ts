import type { ComponentType, SVGProps } from 'react'
import type { Severity } from '../analysis/rules'
import { AlertIcon, InfoIcon, WarningIcon } from './Icons'

export interface SeverityStyle {
  label: string
  text: string
  soft: string
  line: string
  Icon: ComponentType<SVGProps<SVGSVGElement>>
}

/**
 * Severity is carried by an icon *and* a word as well as by colour, so the
 * ranking survives any colour-vision deficiency.
 */
const SEVERITY_STYLES: Record<Severity, SeverityStyle> = {
  critical: {
    label: 'Critical',
    text: 'text-critical',
    soft: 'bg-critical-soft',
    line: 'border-critical-line',
    Icon: AlertIcon,
  },
  warning: {
    label: 'Warning',
    text: 'text-warning',
    soft: 'bg-warning-soft',
    line: 'border-warning-line',
    Icon: WarningIcon,
  },
  info: {
    label: 'Note',
    text: 'text-info',
    soft: 'bg-info-soft',
    line: 'border-info-line',
    Icon: InfoIcon,
  },
}

export function severityStyle(severity: Severity): SeverityStyle {
  return SEVERITY_STYLES[severity]
}
