// Benchmarks + analytics query hooks.

import { useQuery } from '@tanstack/react-query';
import {
  getBenchmarks,
  getBenchmarksByStrategy,
  getCostSummary,
  getSubjectAbSummary,
  type Benchmarks,
  type BenchmarkRange,
  type BenchmarksByStrategy,
  type CostSummary,
} from '@/lib/benchmarks-client';
import { getMonthlyUsage } from '@/lib/usage-client';
import { qk } from '@/lib/query-keys';

export function useBenchmarks(projectId: string | null, range: BenchmarkRange) {
  return useQuery({
    queryKey: qk.benchmarks(projectId ?? '__no_project__', range),
    queryFn: () => {
      if (projectId === null) throw new Error('useBenchmarks called without projectId');
      return getBenchmarks(projectId, range);
    },
    enabled: projectId !== null,
  });
}

export function useBenchmarksByStrategy(projectId: string | null, range: BenchmarkRange = '30d') {
  return useQuery({
    queryKey: [...qk.benchmarksByStrategy(projectId ?? '__no_project__'), range] as const,
    queryFn: () => {
      if (projectId === null) throw new Error('useBenchmarksByStrategy called without projectId');
      return getBenchmarksByStrategy(projectId, range);
    },
    enabled: projectId !== null,
  });
}

export function useCostSummary(projectId: string | null, range: BenchmarkRange = 'mtd') {
  return useQuery({
    queryKey: [...qk.costSummary(projectId ?? '__no_project__'), range] as const,
    queryFn: () => {
      if (projectId === null) throw new Error('useCostSummary called without projectId');
      return getCostSummary(projectId, range);
    },
    enabled: projectId !== null,
  });
}

export function useSubjectAbSummary(projectId: string | null, range: BenchmarkRange = '30d') {
  return useQuery({
    queryKey: [...qk.subjectAbSummary(projectId ?? '__no_project__'), range] as const,
    queryFn: () => {
      if (projectId === null) throw new Error('useSubjectAbSummary called without projectId');
      return getSubjectAbSummary(projectId, range);
    },
    enabled: projectId !== null,
  });
}

export function useMonthlyUsage(projectId: string | null, month?: string) {
  return useQuery({
    queryKey: qk.usage(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useMonthlyUsage called without projectId');
      return getMonthlyUsage(projectId, month);
    },
    enabled: projectId !== null,
  });
}

export type { Benchmarks, BenchmarkRange, BenchmarksByStrategy, CostSummary };
