import { logger } from '../../../core/logger';
import { isValidEmail, isValidUsername, isValidPassword, isValidDisplayName } from '../../../core/utils/validation';
import type { UserProfile } from '../../../core/auth/types/auth.types';

export interface SettingsData {
  displayName: string;
  username: string;
  email: string;
  password?: string;
  avatarUrl?: string;
  privateAccount: boolean;
  directMessages: 'everyone' | 'friends' | 'nobody';
  allowDownloads: boolean;
  pushNotifications: boolean;
  emailNotifications: boolean;
  mentionsAndTags: boolean;
}

export interface SettingsValidationResult {
  valid: boolean;
  errors: Partial<Record<keyof SettingsData, string>>;
}

/**
 * Service for handling settings operations
 */
export const settingsService = {
  /**
   * Validate settings form data
   */
  validate(data: SettingsData): SettingsValidationResult {
    const errors: Partial<Record<keyof SettingsData, string>> = {};

    if (!isValidDisplayName(data.displayName)) {
      errors.displayName = 'Display name must be 1-50 characters';
    }

    if (!isValidUsername(data.username)) {
      errors.username = 'Username must be 3-30 characters, alphanumeric and underscores only';
    }

    if (!isValidEmail(data.email)) {
      errors.email = 'Please enter a valid email address';
    }

    if (data.password && !isValidPassword(data.password)) {
      errors.password = 'Password must be at least 8 characters with at least one letter and one number';
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors,
    };
  },

  /**
   * Save settings to backend
   */
  async save(data: SettingsData, currentUser: UserProfile | null): Promise<UserProfile> {
    if (!currentUser) {
      throw new Error('Not authenticated');
    }

    // Validate before saving
    const validation = this.validate(data);
    if (!validation.valid) {
      throw new Error('Validation failed');
    }

    // TODO: Implement actual API call
    logger.info('[Swipe] settingsService', 'Saving settings', { ...data, password: '***' });

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Return updated user profile
    return {
      ...currentUser,
      displayName: data.displayName,
      username: data.username,
      email: data.email,
      avatarUrl: data.avatarUrl ?? currentUser.avatarUrl,
    };
  },

  /**
   * Change password
   */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    // TODO: Implement change password API call
    logger.info('[Swipe] settingsService', 'Change password', {
      currentPasswordProvided: currentPassword.length > 0,
      newPasswordProvided: newPassword.length > 0,
    });

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1000));
  },

  /**
   * Delete account
   */
  async deleteAccount(password: string): Promise<void> {
    // TODO: Implement delete account API call
    logger.info('[Swipe] settingsService', 'Delete account', { passwordProvided: password.length > 0 });

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1000));
  },

  /**
   * Export user data
   */
  async exportData(): Promise<Blob> {
    // TODO: Implement export data API call
    logger.info('[Swipe] settingsService', 'Export data');
    
    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1000));
    
    return new Blob([JSON.stringify({}, null, 2)], { type: 'application/json' });
  },
};