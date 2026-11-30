export interface DefaultCategory {
  name: string;
  color: string;
  covered_by_bills?: boolean;
}

/** Starter categories from the product brief. Colours echo the reference spreadsheet's chips. */
export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  { name: 'Food', color: '#B7E1A1' },
  { name: 'Transport', color: '#F9B26B' },
  { name: 'School Related', color: '#FFE97A' },
  { name: 'Shopping & Lifestyle', color: '#C9A8F0' },
  { name: 'Bills', color: '#9FC5E8', covered_by_bills: true },
  { name: 'Entertainment', color: '#8ED1E6' },
  { name: 'Other', color: '#C9B48A' },
];

export const FALLBACK_COLOR = '#D9D9D9';
