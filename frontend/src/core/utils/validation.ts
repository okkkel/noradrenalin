/**
 * Validation utilities
 * Pure functions for validating user input
 */

/**
 * Email validation regex (RFC 5322 compliant - simplified)
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Username validation: alphanumeric and underscores only, 3-30 chars
 */
const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,30}$/;

/**
 * Password validation: min 8 chars, at least one letter and one number
 */
const PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

/**
 * Validate email format
 */
export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

/**
 * Validate username format
 */
export function isValidUsername(username: string): boolean {
  return USERNAME_REGEX.test(username.trim());
}

/**
 * Validate password strength
 */
export function isValidPassword(password: string): boolean {
  return PASSWORD_REGEX.test(password);
}

/**
 * Validate URL format
 */
export function isValidUrl(url: string): boolean {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if string is empty or whitespace only
 */
export function isEmpty(value: string): boolean {
  return value.trim().length === 0;
}

/**
 * Check if string length is within range
 */
export function isLengthInRange(value: string, min: number, max: number): boolean {
  const length = value.trim().length;
  return length >= min && length <= max;
}

/**
 * Validate display name (1-50 chars, no leading/trailing spaces)
 */
export function isValidDisplayName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length >= 1 && trimmed.length <= 50 && trimmed === name;
}

/**
 * Validate bio (max 500 chars)
 */
export function isValidBio(bio: string): boolean {
  return bio.length <= 500;
}

/**
 * Validate hashtag format
 */
export function isValidHashtag(tag: string): boolean {
  return /^#[a-zA-Z0-9_äöüÄÖÜ]{1,50}$/.test(tag);
}

/**
 * Validate video title (1-100 chars)
 */
export function isValidVideoTitle(title: string): boolean {
  const trimmed = title.trim();
  return trimmed.length >= 1 && trimmed.length <= 100;
}

/**
 * Validate video description (max 2200 chars)
 */
export function isValidVideoDescription(description: string): boolean {
  return description.length <= 2200;
}

/**
 * Validate tags string (comma-separated, each tag max 30 chars, max 10 tags)
 */
export function isValidTags(tags: string): { valid: boolean; parsedTags: string[] } {
  const parsed = tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const valid = parsed.length <= 10 && parsed.every((t) => t.length <= 30);
  return { valid, parsedTags: parsed };
}

/**
 * Get password strength score (0-4)
 */
export function getPasswordStrength(password: string): number {
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[A-Z]/.test(password)) score++;
  if (/[a-z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  return Math.min(score, 4);
}

/**
 * Password strength label
 */
export function getPasswordStrengthLabel(score: number): string {
  const labels = ['Very Weak', 'Weak', 'Fair', 'Strong', 'Very Strong'];
  return labels[Math.min(score, 4)];
}

/**
 * Validation result type
 */
export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

/**
 * Create a validation result
 */
export function createValidationResult(valid: boolean, errors: Record<string, string> = {}): ValidationResult {
  return { valid, errors };
}

/**
 * Combine multiple validation results
 */
export function combineValidations(...results: ValidationResult[]): ValidationResult {
  const errors: Record<string, string> = {};
  let valid = true;
  for (const result of results) {
    if (!result.valid) valid = false;
    Object.assign(errors, result.errors);
  }
  return { valid, errors };
}