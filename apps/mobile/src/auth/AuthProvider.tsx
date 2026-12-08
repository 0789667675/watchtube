import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import {
  apiPost,
  getApiErrorMessage,
  getSessionCheckFailure,
  isUnauthorizedError,
  subscribeToUnauthorized,
} from '@/api/client';
import { parseSession, type MobileUserSession } from '@/api/contracts';
import { mobileAuthApi } from '@/auth/mobileAuthApi';
import {
  shouldClearLocalSessionAfterLogout,
  shouldRefreshSessionOnForeground,
} from '@/auth/sessionLifecycle';

interface AuthContextValue {
  user: MobileUserSession | null;
  isCheckingSession: boolean;
  sessionError: string | null;
  refreshSession: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  requestEmailVerification: () => Promise<{ alreadyVerified: boolean; message?: string }>;
  createChannel: (input: { name: string; handle: string; description?: string }) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MobileUserSession | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const sessionVersion = useRef(0);

  const invalidateSession = useCallback(() => {
    sessionVersion.current += 1;
    setUser(null);
    setSessionError(null);
    setIsCheckingSession(false);
  }, []);

  useEffect(() => subscribeToUnauthorized(invalidateSession), [invalidateSession]);

  const refreshSession = useCallback(async () => {
    const request = ++sessionVersion.current;
    setIsCheckingSession(true);
    setSessionError(null);
    try {
      const session = parseSession(await mobileAuthApi.currentUser());
      if (request === sessionVersion.current) setUser(session);
    } catch (error) {
      if (request === sessionVersion.current) {
        const failure = getSessionCheckFailure(error);
        if (failure.clearSession) setUser(null);
        setSessionError(failure.message);
      }
    } finally {
      if (request === sessionVersion.current) setIsCheckingSession(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const request = ++sessionVersion.current;
    mobileAuthApi.currentUser()
      .then((session) => {
        if (active && request === sessionVersion.current) {
          setUser(parseSession(session));
          setSessionError(null);
        }
      })
      .catch((error: unknown) => {
        if (active && request === sessionVersion.current) {
          const failure = getSessionCheckFailure(error);
          if (failure.clearSession) setUser(null);
          setSessionError(failure.message);
        }
      })
      .finally(() => {
        if (active && request === sessionVersion.current) setIsCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let previousState = AppState.currentState;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (shouldRefreshSessionOnForeground(previousState, nextState)) {
        void refreshSession();
      }
      previousState = nextState;
    });

    return () => subscription.remove();
  }, [refreshSession]);

  const signIn = useCallback(async (email: string, password: string) => {
    const request = ++sessionVersion.current;
    setSessionError(null);
    let loginAccepted = false;
    try {
      await mobileAuthApi.signIn(email, password);
      loginAccepted = true;
      const session = parseSession(await mobileAuthApi.currentUser());
      if (!session) {
        throw new Error('The API did not establish a session after sign-in.');
      }
      if (request === sessionVersion.current) setUser(session);
    } catch (error) {
      if (request === sessionVersion.current) setUser(null);
      const message = loginAccepted && isUnauthorizedError(error)
        ? 'Sign-in completed, but the native API session cookie was not accepted. Check the API host and cookie support, then retry.'
        : getApiErrorMessage(error, 'Sign-in failed. Please try again.');
      throw new Error(message);
    }
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    setSessionError(null);
    try {
      await mobileAuthApi.register(email, password);
    } catch (error) {
      throw new Error(
        getApiErrorMessage(error, 'Registration failed. Please check your details and try again.'),
      );
    }
    await signIn(email, password);
  }, [signIn]);

  const requestEmailVerification = useCallback(async () => {
    setSessionError(null);
    try {
      return await mobileAuthApi.requestEmailVerification();
    } catch (error) {
      throw new Error(getApiErrorMessage(error, 'Email verification could not be requested.'));
    }
  }, []);

  const createChannel = useCallback(async (input: { name: string; handle: string; description?: string }) => {
    const request = sessionVersion.current;
    setSessionError(null);
    try {
      await apiPost<unknown>('/channels', input);
      if (request !== sessionVersion.current) return;
      const session = parseSession(await mobileAuthApi.currentUser());
      if (session && request === sessionVersion.current) setUser(session);
    } catch (error) {
      throw new Error(getApiErrorMessage(error, 'Channel creation failed. Please try again.'));
    }
  }, []);

  const signOut = useCallback(async () => {
    setSessionError(null);
    try {
      await mobileAuthApi.signOut();
      invalidateSession();
    } catch (error) {
      if (shouldClearLocalSessionAfterLogout(error)) invalidateSession();
      throw new Error(getApiErrorMessage(error, 'Sign-out failed. Please retry.'));
    }
  }, [invalidateSession]);

  const value = useMemo(() => ({
    user,
    isCheckingSession,
    sessionError,
    refreshSession,
    signIn,
    register,
    requestEmailVerification,
    createChannel,
    signOut,
  }), [
    user,
    isCheckingSession,
    sessionError,
    refreshSession,
    signIn,
    register,
    requestEmailVerification,
    createChannel,
    signOut,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthSession(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuthSession must be used inside AuthProvider.');
  return context;
}
