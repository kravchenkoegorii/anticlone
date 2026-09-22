export type RiskLevel = 'low' | 'review' | 'high';

export interface RiskScale {
  level: RiskLevel;
  label: string;
  minScore: number;
}

export const riskScale: readonly RiskScale[] = [
  { level: 'high', label: 'High similarity', minScore: 0.8 },
  { level: 'review', label: 'Review', minScore: 0.5 },
  { level: 'low', label: 'Low similarity', minScore: 0 },
];
const lowRisk: RiskScale = { level: 'low', label: 'Low similarity', minScore: 0 };

export function riskForScore(score: number): RiskScale {
  return riskScale.find((item) => score >= item.minScore) ?? lowRisk;
}

export function formatPercent(score: number): string {
  return new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 }).format(score);
}
