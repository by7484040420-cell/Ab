import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { apiFetch } from '../lib/api';
import type { AuthUser, Business, IntegrationsMeta } from '../types';

interface AuthContextValue {
  firebaseUser: User | null;
  authUser: AuthUser | null;
  businesses: Business[];
  activeBusiness: Business | null;
  setActiveBusinessId: (id: number) => void;
  integrations: IntegrationsMeta | null;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<number | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadAccountData = useCallback(async () => {
    try {
      setAuthError(null);
      const res = await apiFetch<{
        user: AuthUser;
        businesses: Business[];
        integrations: IntegrationsMeta;
      }>('/api/me');
      setAuthUser(res.user);
      setBusinesses(res.businesses);
      setIntegrations(res.integrations);
      setActiveBusinessId((prev) => {
        if (prev && res.businesses.some((b) => b.id === prev)) return prev;
        return res.businesses[0]?.id ?? null;
      });
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to verify session with server.');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadAccountData();
      } else {
        setAuthUser(null);
        setBusinesses([]);
        setActiveBusinessId(null);
        setIntegrations(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [loadAccountData]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      setAuthError(err?.message || 'Sign-in cancelled or failed.');
    }
  };

  const logout = async () => {
    await signOut(auth);
  };

  const activeBusiness =
    businesses.find((b) => b.id === activeBusinessId) || businesses[0] || null;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        authUser,
        businesses,
        activeBusiness,
        setActiveBusinessId,
        integrations,
        loading,
        authError,
        signInWithGoogle,
        logout,
        refreshSession: loadAccountData,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
