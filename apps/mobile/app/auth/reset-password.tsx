import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuthSession } from '@/auth/AuthProvider';
import { mobileAuthApi } from '@/auth/mobileAuthApi';
import { getApiErrorMessage } from '@/api/client';
import { ActionButton } from '@/components/ViewerStates';
import { colors } from '@/theme';

export default function PasswordResetScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const router = useRouter();
  const { refreshSession } = useAuthSession();
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const token = rawToken?.trim() ?? '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      if (token) {
        await mobileAuthApi.confirmPasswordReset(token, password);
        await refreshSession();
        setPassword('');
        setMessage('Password updated. Sign in again on all devices.');
      } else {
        await mobileAuthApi.requestPasswordReset(email.trim());
        setMessage('If an account exists for that email, password reset instructions may be sent.');
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'The password reset request could not be completed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.fill}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.content}>
          <Text style={styles.heading}>{token ? 'Choose a new password' : 'Reset your password'}</Text>
          <Text style={styles.subtitle}>Enter your account details to continue.</Text>
          {token ? (
            <TextInput
              accessibilityLabel="New password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              maxLength={128}
              placeholder="New password"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
          ) : (
            <TextInput
              accessibilityLabel="Email"
              value={email}
              onChangeText={setEmail}
              autoComplete="email"
              textContentType="emailAddress"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={254}
              placeholder="Email"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
          )}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {message ? <Text accessibilityRole="status" style={styles.muted}>{message}</Text> : null}
          <ActionButton
            title={submitting ? 'Please wait…' : token ? 'Update password' : 'Request reset'}
            onPress={() => void submit()}
            disabled={submitting || (token ? password.length < 8 : !email.trim())}
          />
          {message && token ? (
            <ActionButton
              title="Back to sign in"
              onPress={() => router.replace('/(tabs)/account')}
              secondary
            />
          ) : null}
          <ActionButton title="Back" onPress={() => router.back()} secondary disabled={submitting} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: 'center', gap: 14, padding: 24 },
  heading: { color: colors.text, fontSize: 26, fontWeight: '800' },
  subtitle: { color: colors.muted, fontSize: 14 },
  input: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: 14,
  },
  error: { color: colors.danger, fontSize: 13 },
  muted: { color: colors.muted, fontSize: 13 },
});
