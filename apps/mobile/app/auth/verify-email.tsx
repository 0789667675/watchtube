import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { mobileAuthApi } from '@/auth/mobileAuthApi';
import { getApiErrorMessage } from '@/api/client';
import { ActionButton } from '@/components/ViewerStates';
import { colors } from '@/theme';

export default function VerifyEmailScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const router = useRouter();
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const token = rawToken?.trim() ?? '';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const verify = async () => {
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      await mobileAuthApi.confirmEmailVerification(token);
      setMessage('Email verified.');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Email verification could not be completed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.fill}>
      <View style={styles.content}>
        <Text style={styles.heading}>Verify your email</Text>
        {token ? (
          <ActionButton
            title={submitting ? 'Verifying…' : 'Verify email'}
            onPress={() => void verify()}
            disabled={submitting || Boolean(message)}
          />
        ) : (
          <Text accessibilityRole="alert" style={styles.error}>This verification link is missing its token.</Text>
        )}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {message ? <Text accessibilityRole="status" style={styles.muted}>{message}</Text> : null}
        <ActionButton title="Back to account" onPress={() => router.replace('/(tabs)/account')} secondary />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: 'center', gap: 14, padding: 24 },
  heading: { color: colors.text, fontSize: 26, fontWeight: '800' },
  error: { color: colors.danger, fontSize: 13 },
  muted: { color: colors.muted, fontSize: 13 },
});
