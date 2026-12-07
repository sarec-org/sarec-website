'use client';
/** 指令 148：「找工人·接活儿」从顶部主导航挪到页脚「服务」栏（照旧跟开关走：两个都关不出） */
import Link from 'next/link';
import { JOBS_ENTRY, useJobsEntry } from './useJobsEntry';

export function JobsFooterLink({ className }: { className?: string }) {
  const show = useJobsEntry();
  if (!show) return null;
  return (
    <li>
      <Link href={JOBS_ENTRY.href} className={className}>
        {JOBS_ENTRY.label}
      </Link>
    </li>
  );
}
