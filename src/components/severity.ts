import type { ComponentType, SVGProps } from 'react'
import type { Severity } from '../analysis/rules'
import { AlertIcon, InfoIcon, WarningIcon } from './Icons'

interface SeverityStyle {
  label: string
  text: string
  soft: string
  line: string
  Icon: ComponentType<SVGProps<SVGSVGElement>>
}

/**
 * Every severity carries an icon and a word as well as a colour, so the
 * ranking survives any colour-vision deficiency.
 */
export const SEVERITY_STYLE: Record<Severity, SeverityStyle> = {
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
