import { REGULATION_M_B } from './m-b';
import { REGULATION_M_C } from './m-c';
import { REGULATION_M_D } from './m-d';

export type RegulationSource = typeof REGULATION_M_B;

/** All known regulations. The active one is chosen by CURRENT_REG (default m-d). */
export const REGULATIONS: RegulationSource[] = [REGULATION_M_B, REGULATION_M_C, REGULATION_M_D];

export const DEFAULT_REGULATION = 'm-d';
