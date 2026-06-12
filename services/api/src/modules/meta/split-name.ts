/** Split a full name into first + last for Meta CAPI fn/ln user_data. */
export function splitName(name: string | null | undefined): {
  firstName?: string;
  lastName?: string;
} {
  if (!name) return {};
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};
  if (parts.length === 1) return { firstName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}
