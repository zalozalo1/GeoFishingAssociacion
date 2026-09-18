import { Stack } from 'expo-router';

import { LegalDocumentView } from '@/components/legal-document';
import { legalCopy } from '@/content/legal';
import { usePreference } from '@/stores/preferences-store';

export default function PrivacyPolicy() {
  const language = usePreference('language');
  const document = legalCopy[language].privacy;
  return <>
    <Stack.Screen options={{ title: document.title }} />
    <LegalDocumentView document={document} />
  </>;
}
