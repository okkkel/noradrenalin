import { useState, useCallback, useEffect, useRef } from 'react';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { logger } from '../../../core/logger';

export interface SettingsFormData {
  displayName: string;
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  avatarUrl: string;
  privateAccount: boolean;
  directMessages: 'everyone' | 'friends' | 'nobody';
  allowDownloads: boolean;
  pushNotifications: boolean;
  emailNotifications: boolean;
  mentionsAndTags: boolean;
}

export interface UseSettingsReturn {
  /** Form data */
  formData: SettingsFormData;
  /** Active tab */
  activeTab: 'account' | 'privacy' | 'notifications' | 'app-icon';
  /** Set active tab */
  setActiveTab: (tab: 'account' | 'privacy' | 'notifications' | 'app-icon') => void;
  /** Save status */
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';
  /** Error message */
  error: string | null;
  /** Update a single field */
  updateField: <K extends keyof SettingsFormData>(field: K, value: SettingsFormData[K]) => void;
  /** Update multiple fields */
  updateFields: (fields: Partial<SettingsFormData>) => void;
  /** Handle avatar change */
  handleAvatarChange: (file: File) => void;
  /** Trigger file input */
  triggerFileInput: () => void;
  /** File input ref */
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  /** Submit form */
  handleSubmit: (onSave?: (data: SettingsFormData) => Promise<void>) => Promise<void>;
  /** Reset form to initial values */
  resetForm: () => void;
  /** Check if form is dirty */
  isDirty: boolean;
}

const initialFormData: SettingsFormData = {
  displayName: '',
  username: '',
  email: '',
  password: '',
  confirmPassword: '',
  avatarUrl: '',
  privateAccount: false,
  directMessages: 'friends',
  allowDownloads: false,
  pushNotifications: true,
  emailNotifications: false,
  mentionsAndTags: true,
};

/**
 * Hook for managing settings form state
 */
export function useSettings(): UseSettingsReturn {
  const { currentUser } = useAuth();
  const [formData, setFormData] = useState<SettingsFormData>(initialFormData);
  const [activeTab, setActiveTab] = useState<'account' | 'privacy' | 'notifications' | 'app-icon'>('account');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [initialData, setInitialData] = useState<SettingsFormData | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initRef = useRef(false);

  // Initialize form data from currentUser
  const initializeForm = useCallback(() => {
    if (currentUser && !initRef.current) {
      initRef.current = true;
      const data: SettingsFormData = {
        ...initialFormData,
        displayName: currentUser.displayName || '',
        username: currentUser.username || '',
        email: currentUser.email || '',
        avatarUrl: currentUser.avatarUrl || '',
      };
      setFormData(data);
      setInitialData(data);
    }
  }, [currentUser]);

  useEffect(() => {
    initializeForm();
  }, [initializeForm]);

  const updateField = useCallback(<K extends keyof SettingsFormData>(field: K, value: SettingsFormData[K]) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setSaveStatus('idle');
    setError(null);
  }, []);

  const updateFields = useCallback((fields: Partial<SettingsFormData>) => {
    setFormData((prev) => ({ ...prev, ...fields }));
    setSaveStatus('idle');
    setError(null);
  }, []);

  const handleAvatarChange = useCallback((file: File) => {
    const url = URL.createObjectURL(file);
    updateField('avatarUrl', url);
  }, [updateField]);

  const triggerFileInput = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const isDirty = initialData
    ? JSON.stringify(formData) !== JSON.stringify(initialData)
    : false;

  const handleSubmit = useCallback(
    async (onSave?: (data: SettingsFormData) => Promise<void>) => {
      setSaveStatus('saving');
      setError(null);

      try {
        // Validate form
        if (formData.password || formData.confirmPassword) {
          if (formData.password !== formData.confirmPassword) {
            throw new Error('Passwords do not match');
          }
          if (formData.password.length < 8) {
            throw new Error('Password must be at least 8 characters');
          }
        }

        if (onSave) {
          await onSave(formData);
        } else {
          // Simulate API call for now
          logger.info('Settings', 'Saving settings', { ...formData, password: '***' });
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }

        setSaveStatus('saved');
        setInitialData(formData);
        setTimeout(() => setSaveStatus('idle'), 2000);
        logger.info('Settings', 'Settings saved successfully');
      } catch (err) {
        setSaveStatus('error');
        setError(err instanceof Error ? err.message : 'Failed to save settings. Please try again.');
        logger.error('Settings', 'Failed to save settings', err);
      }
    },
    [formData]
  );

  const resetForm = useCallback(() => {
    if (initialData) {
      setFormData(initialData);
    } else {
      setFormData(initialFormData);
    }
    setSaveStatus('idle');
    setError(null);
  }, [initialData]);

  return {
    formData,
    activeTab,
    setActiveTab,
    saveStatus,
    error,
    updateField,
    updateFields,
    handleAvatarChange,
    triggerFileInput,
    fileInputRef,
    handleSubmit,
    resetForm,
    isDirty,
  };
}