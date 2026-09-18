import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { LegalDocument } from '@/content/legal';
import { colors, radii, spacing, type } from '@/constants/theme';

export function LegalDocumentView({ document }: { document: LegalDocument }) {
  return <ScrollView contentContainerStyle={styles.scroll}>
    <View style={styles.content}>
      <Text style={styles.intro}>{document.intro}</Text>
      {document.sections.map((section) => <View key={section.heading} style={styles.section}>
        <Text style={styles.heading}>{section.heading}</Text>
        <Text style={styles.body}>{section.body}</Text>
      </View>)}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: spacing.lg, gap: spacing.md },
  intro: { ...type.body, color: colors.muted, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.primaryFaint, lineHeight: 22 },
  section: { gap: spacing.xs, padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderSoft },
  heading: { ...type.subhead, color: colors.ink },
  body: { ...type.body, color: colors.inkSoft, lineHeight: 23 },
});
