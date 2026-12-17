// Workbench state that lives in the URL, so a link opens the same scenario
// with the same framework and wallet answers.
import {
  DRIVER_DELAYS,
  DRIVER_OPTIONS,
  type DriverMethod,
  type DriverOption,
} from '../scenarios/catalog';
import { BRIDGE_PAGE } from '../scenarios/sandbox';

export type DriverAnswers = Partial<Record<DriverMethod, DriverOption['value']>>;

export interface WorkbenchState {
  variant: string;
  answers: DriverAnswers;
  delay: number;
}

const PARAM: Record<DriverMethod, string> = {
  connect: 'connect',
  signMessage: 'sign',
  submitTransaction: 'submit',
};

export function readState(search: string, variants: string[], methods: DriverMethod[]): WorkbenchState {
  const params = new URLSearchParams(search);
  const variant = params.get('framework');
  const answers: DriverAnswers = {};
  for (const method of methods) {
    const value = params.get(PARAM[method]);
    if (value && DRIVER_OPTIONS[method].some((option) => option.value === value)) {
      answers[method] = value as DriverOption['value'];
    }
  }
  const delay = Number(params.get('delay'));
  return {
    variant: variant && variants.includes(variant) ? variant : variants[0],
    answers,
    delay: DRIVER_DELAYS.some((d) => d.value === delay) ? delay : 0,
  };
}

export function writeState(state: WorkbenchState, defaultVariant: string): string {
  const params = new URLSearchParams();
  if (state.variant !== defaultVariant) params.set('framework', state.variant);
  for (const [method, value] of Object.entries(state.answers)) {
    if (value) params.set(PARAM[method as DriverMethod], value);
  }
  if (state.delay) params.set('delay', String(state.delay));
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** The message the page sends the preview (see the studio file in each sandbox). */
export function bridgeMessage(state: WorkbenchState, methods: DriverMethod[], theme: 'light' | 'dark') {
  const scenarios: Record<string, string> = {};
  const delays: Record<string, number> = {};
  for (const method of methods) {
    const value = state.answers[method];
    if (value) scenarios[method] = value;
    if (state.delay) delays[method] = state.delay;
  }
  return { source: BRIDGE_PAGE, theme, driver: { scenarios, delays } };
}
