import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { webAuthMode } from '../lib/platform';
import { toast } from 'sonner';

export function SavedCredentials({
  read,
}: {
  read: () => Promise<Record<string, string>>;
}) {
  const [visible, setVisible] = useState<Record<string, string> | null>(null);
  const [loading, setLoading] = useState(false);
  const version = useRef(0);
  useEffect(() => {
    const hide = () => {
      version.current++;
      setLoading(false);
      setVisible(null);
    };
    window.addEventListener('blur', hide);
    const timer = visible ? window.setTimeout(hide, 30000) : undefined;
    return () => {
      version.current++;
      window.clearTimeout(timer);
      window.removeEventListener('blur', hide);
    };
  }, [visible]);
  async function show() {
    const id = ++version.current;
    setLoading(true);
    try {
      const credentials = await read();
      if (id === version.current) setVisible(credentials);
    } catch {
      if (id === version.current)
        toast.error('Confirm your identity to reveal saved credentials.');
    } finally {
      if (id === version.current) setLoading(false);
    }
  }
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p>
        Leave a masked value unchanged to keep it. Replace the entire field to
        update it, or empty an optional field to clear it.
      </p>
      {webAuthMode() === 'gateway' && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => (visible ? setVisible(null) : void show())}
        >
          {visible ? 'Hide saved values' : 'Reveal saved values for 30 seconds'}
        </Button>
      )}
      {visible && (
        <dl>
          {Object.entries(visible).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="break-all font-mono text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
