import { useEffect, useState } from 'react';
import { runtimeSchema, type Runtime } from '@starter/contracts';
import { request } from '../api/client.js';
import { SandboxApp } from './SandboxApp.js';
import { useNotifications } from '../components/Notifications.js';

/** Sandbox-only entry. A failed or preview runtime never renders a fixture interface. */
export function Bootstrap() {
  const [runtime, setRuntime] = useState<Runtime>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { error } = useNotifications();
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void request('/runtime', runtimeSchema, { signal: controller.signal })
      .then((value) => {
        if (value.mode !== 'sandbox')
          throw new Error('This page requires the sandbox server entry point');
        if (!controller.signal.aborted) setRuntime(value);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setFailed(true);
          error(reason, 'runtime');
        }
      });
    return () => controller.abort();
  }, [attempt, error]);
  if (!runtime)
    return (
      <main className="sandbox-loading">
        <h1>{failed ? 'Configuration Unavailable' : 'Loading Application'}</h1>
        <p>
          {failed
            ? 'The server mode could not be verified. Reload its configuration to continue.'
            : 'Checking the server configuration.'}
        </p>
        {failed && (
          <button onClick={() => setAttempt((value) => value + 1)}>
            Reload Configuration
          </button>
        )}
      </main>
    );
  return runtime.mode === 'sandbox' ? <SandboxApp runtime={runtime} /> : null;
}
