'use client';
/** 节日祝福邮件（指令 171；只有管理员）：内容见 components/crm/staff/HolidayMail.tsx，规则见 lib/crm/holidayMail.ts */
import { StaffGate } from '@/components/crm/staff/StaffGate';
import { HolidayMail } from '@/components/crm/staff/HolidayMail';

export default function Page() {
  return (
    <StaffGate title="节日祝福邮件" role="admin" wide>
      {() => <HolidayMail />}
    </StaffGate>
  );
}
