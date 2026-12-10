import type { CalculatorModel } from './types';
import { ti84 } from './ti-84';

export const ti83: CalculatorModel = {
  id: 'ti-83',
  name: 'TI-83 Plus Calculator Online Free',
  slug: 'ti-83',
  description: 'Free online TI-83 Plus graphing calculator simulator with Y= function plotting, statistics, trig, and table mode. No download needed.',
  displayName: 'TI-83 Plus',
  shortName: 'TI-83',
  bodyGradient: 'linear-gradient(145deg, #1b1f2a 0%, #262c3a 100%)',
  features: {
    graphing: true,
    matrix: true,
    programming: true,
    complexNumbers: true,
    solver: false,
  },
  seoKeywords: [
    'ti-83 plus calculator online',
    'online ti-83 graphing calculator',
    'ti-83 calculator online free',
    'ti 83 plus online',
  ],
  keyLayout: ti84.keyLayout,
};
