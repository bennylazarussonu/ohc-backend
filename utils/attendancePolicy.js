export const ROSTER_CODES = [
  { code: "D", label: "Day shift" },
  { code: "D1", label: "Day shift 1" },
  { code: "D2", label: "Day shift 2" },
  { code: "D1'", label: "Day shift 1 (alternate)" },
  { code: "DK", label: "Day shift (DK)" },
  { code: "DM", label: "Day shift (DM)" },
  { code: "N", label: "Night shift" },
  { code: "G", label: "General shift" },
  { code: "B", label: "Shift B" },
  { code: "NS", label: "Night shift (NS)" },
  { code: "O", label: "Weekly off" },
  { code: "PH", label: "Public holiday" },
  { code: "L", label: "Leave" },
  { code: "CO", label: "Comp off" },
  { code: "A", label: "Roster exception (A)" },
  { code: "NEW JOINING", label: "New joining" },
  { code: "RELIEVER DUTY", label: "Reliever duty" },
  { code: "RESIGNED", label: "Resigned" },
  { code: "TERMINATED", label: "Terminated" },
];

export const ATTENDANCE_CODES = [
  { code: "P", label: "Present", paidDayWeight: 1 },
  { code: "W", label: "Weekly off", paidDayWeight: 1 },
  { code: "PH", label: "Public holiday", paidDayWeight: 1 },
  { code: "CO", label: "Comp off", paidDayWeight: 1 },
  { code: "A", label: "Absent", paidDayWeight: 0 },
  { code: "L", label: "Leave", paidDayWeight: 0 },
];

export function getMonthDays(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

export function getDatesInMonth(month) {
  const days = getMonthDays(month);
  return Array.from({ length: days }, (_, index) =>
    `${month}-${String(index + 1).padStart(2, "0")}`,
  );
}

export function summarizeAttendance(record, month, paidDayWeights = null) {
  const totals = Object.fromEntries(
    ATTENDANCE_CODES.map(({ code }) => [code, 0]),
  );
  for (const day of record.days || []) {
    if (day.attendance_code && totals[day.attendance_code] !== undefined) {
      totals[day.attendance_code] += 1;
    }
  }
  const paidDays = ATTENDANCE_CODES.reduce(
    (sum, item) => sum + totals[item.code] * (paidDayWeights?.[item.code] ?? item.paidDayWeight),
    0,
  );
  const quantity = getMonthDays(month) ? paidDays / getMonthDays(month) : 0;
  const rate = Number(record.monthly_rate || 0);
  return {
    counts: totals,
    paid_days: paidDays,
    quantity: Number(quantity.toFixed(5)),
    monthly_rate: rate,
    amount: Number((rate * quantity).toFixed(2)),
  };
}
