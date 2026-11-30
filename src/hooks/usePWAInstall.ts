import { useState, useEffect, useCallback } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PWADiagnosticInfo {
  isManifestLinked: boolean;
  manifestHref: string | null;
  hasSwSupport: boolean;
  isSwActive: boolean;
  isPromptCaptured: boolean;
  isStandalone: boolean;
  isIOS: boolean;
  isInAppBrowser: boolean;
  promptTimestamp: number | null;
  userAgent: string;
}

export function usePWAInstall() {
  const getInitialPrompt = (): BeforeInstallPromptEvent | null => {
    if (typeof window === 'undefined') return null;
    return (window as any).__arixonPwaState?.deferredPrompt || null;
  };

  const getInitialInstalled = (): boolean => {
    if (typeof window === 'undefined') return false;
    if ((window as any).__arixonPwaState?.isInstalled) return true;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true ||
      document.referrer.includes('android-app://')
    );
  };

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(getInitialPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(getInitialInstalled);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState<boolean>(false);
  const [installStatus, setInstallStatus] = useState<'idle' | 'installing' | 'accepted' | 'dismissed'>('idle');
  const [diagnostic, setDiagnostic] = useState<PWADiagnosticInfo | null>(null);

  const evaluateDiagnostics = useCallback(async () => {
    if (typeof window === 'undefined') return;

    const manifestEl = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    const ua = window.navigator.userAgent.toLowerCase();
    const isApple = /iphone|ipad|ipod/.test(ua);
    const inApp = /fban|fbav|instagram|tiktok|micromessenger|snapchat|line\//i.test(ua);
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true ||
      document.referrer.includes('android-app://');

    let swActive = Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);
    if (!swActive && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        swActive = Boolean(reg && (reg.active || navigator.serviceWorker.controller));
      } catch {
        // Ignore registration query failures
      }
    }

    const promptObj = deferredPrompt || (window as any).__arixonPwaState?.deferredPrompt || null;
    const timestamp = (window as any).__arixonPwaState?.promptTimestamp || null;

    setDiagnostic({
      isManifestLinked: Boolean(manifestEl),
      manifestHref: manifestEl ? manifestEl.href : null,
      hasSwSupport: 'serviceWorker' in navigator,
      isSwActive: swActive,
      isPromptCaptured: Boolean(promptObj),
      isStandalone: standalone,
      isIOS: isApple,
      isInAppBrowser: inApp,
      promptTimestamp: timestamp,
      userAgent: window.navigator.userAgent,
    });
  }, [deferredPrompt]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Detect environment
    const ua = window.navigator.userAgent.toLowerCase();
    const isApple = /iphone|ipad|ipod/.test(ua);
    setIsIOS(isApple);

    const inApp = /fban|fbav|instagram|tiktok|micromessenger|snapchat|line\//i.test(ua);
    setIsInAppBrowser(inApp);

    // Sync from global store if already captured
    const globalState = (window as any).__arixonPwaState;
    if (globalState?.deferredPrompt) {
      setDeferredPrompt(globalState.deferredPrompt);
    }
    if (globalState?.isInstalled) {
      setIsInstalled(true);
    }

    // Custom Event Listener from early boot script
    const onPromptReady = (e: any) => {
      const promptEvent = e.detail || (window as any).__arixonPwaState?.deferredPrompt;
      if (promptEvent) {
        setDeferredPrompt(promptEvent);
      }
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setInstallStatus('accepted');
    };

    const onSwReady = () => {
      void evaluateDiagnostics();
    };

    // Global listener registration
    const listener = (prompt: any) => {
      if (prompt) setDeferredPrompt(prompt);
    };
    if (globalState?.listeners) {
      globalState.listeners.add(listener);
    }

    // Standard DOM event fallback in case fired after component mount
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      if (globalState) {
        globalState.deferredPrompt = e as BeforeInstallPromptEvent;
        globalState.promptTimestamp = Date.now();
      }
    };

    window.addEventListener('arixon:pwa-prompt-ready', onPromptReady);
    window.addEventListener('arixon:pwa-app-installed', onAppInstalled);
    window.addEventListener('arixon:sw-ready', onSwReady);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    navigator.serviceWorker?.addEventListener('controllerchange', onSwReady);
    navigator.serviceWorker?.ready?.then(() => onSwReady()).catch(() => {});

    void evaluateDiagnostics();

    return () => {
      if (globalState?.listeners) {
        globalState.listeners.delete(listener);
      }
      window.removeEventListener('arixon:pwa-prompt-ready', onPromptReady);
      window.removeEventListener('arixon:pwa-app-installed', onAppInstalled);
      window.removeEventListener('arixon:sw-ready', onSwReady);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      navigator.serviceWorker?.removeEventListener('controllerchange', onSwReady);
    };
  }, [evaluateDiagnostics]);

  const triggerInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unsupported'> => {
    const globalState = typeof window !== 'undefined' ? (window as any).__arixonPwaState : null;
    const promptEvent = globalState?.deferredPrompt || deferredPrompt;
    if (!promptEvent) {
      return 'unsupported';
    }

    setInstallStatus('installing');

    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      // Chromium invalidates a BeforeInstallPromptEvent after one prompt() call regardless of outcome.
      if (globalState) {
        globalState.deferredPrompt = null;
      }
      setDeferredPrompt(null);

      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
        setInstallStatus('accepted');
        if (globalState) {
          globalState.isInstalled = true;
        }
      } else {
        setInstallStatus('dismissed');
      }
      void evaluateDiagnostics();
      return choice.outcome;
    } catch (err) {
      console.warn('[PWA] Error executing prompt():', err);
      if (globalState) {
        globalState.deferredPrompt = null;
      }
      setDeferredPrompt(null);
      setInstallStatus('idle');
      return 'unsupported';
    }
  }, [deferredPrompt, evaluateDiagnostics]);

  const refreshCheck = useCallback(async () => {
    const globalState = typeof window !== 'undefined' ? (window as any).__arixonPwaState : null;
    if (globalState?.deferredPrompt) {
      setDeferredPrompt(globalState.deferredPrompt);
    }
    if (globalState?.isInstalled) {
      setIsInstalled(true);
    }
    if ('serviceWorker' in navigator) {
      try {
        const existingReg = await navigator.serviceWorker.getRegistration('/');
        if (!existingReg) {
          await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
        }
      } catch {
        // Ignore SW registration error on restricted contexts
      }
    }
    await evaluateDiagnostics();
  }, [evaluateDiagnostics]);

  return {
    isInstallable: Boolean(deferredPrompt || (typeof window !== 'undefined' && (window as any).__arixonPwaState?.deferredPrompt)),
    isInstalled,
    isIOS,
    isInAppBrowser,
    installStatus,
    diagnostic,
    triggerInstall,
    refreshCheck,
  };
}
