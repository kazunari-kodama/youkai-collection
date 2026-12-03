import { RANK_ORDER } from '../types/skill';

/** 経験値からランクを決める（SS は人数制限つきの別枠なので、経験値では到達しない） */
export function computeRank(exp: number): string {
  if (exp >= 2000) return 'S';
  if (exp >= 500)  return 'A';
  if (exp >= 100)  return 'B';
  return 'C';
}

/** have が need 以上のランクか */
export function rankAtLeast(have: string, need: string): boolean {
  return (RANK_ORDER[have] ?? 0) >= (RANK_ORDER[need] ?? 0);
}
