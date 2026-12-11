/**
 * Shared Sample Masking Policy (FR-041, FR-042, P4.4).
 * Ensures sensitive values from datasets or database previews are masked before entering LLM context.
 */
const SENSITIVE_COL_REGEX = /(password|passwd|secret|token|api_key|apikey|ssn|social_security|credit_card|card_number|cvv|pin|tax_id|salary|dob|birth)/i;
const EMAIL_VALUE_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const SSN_VALUE_REGEX = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD_VALUE_REGEX = /\b(?:\d[ -]*?){13,16}\b/g;

export function maskSampleValue(columnName: string, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (SENSITIVE_COL_REGEX.test(columnName)) {
    return '[MASKED]';
  }
  if (typeof value === 'string') {
    let masked = value
      .replace(EMAIL_VALUE_REGEX, (m) => {
        const at = m.indexOf('@');
        return `${m.slice(0, 2)}***${m.slice(at)}`;
      })
      .replace(SSN_VALUE_REGEX, '***-**-****')
      .replace(CARD_VALUE_REGEX, '****-****-****-****');
    if (masked.length > 120) {
      masked = masked.slice(0, 117) + '...';
    }
    return masked;
  }
  return value;
}

export function maskPreviewRows(rows: Record<string, unknown>[], maxRows = 5): Record<string, unknown>[] {
  return rows.slice(0, maxRows).map((row) => {
    const masked: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      masked[k] = maskSampleValue(k, v);
    }
    return masked;
  });
}
