'use client';
import { useEffect } from 'react';
import { useTranslationSettings } from '@gitroom/react/translation/get.transation.service.client';

export function WorkspaceLanguage(): null {
  const translator = useTranslationSettings();
  useEffect(() => {
    if (translator.resolvedLanguage !== 'zh') void translator.changeLanguage('zh');
  }, [translator]);
  return null;
}
