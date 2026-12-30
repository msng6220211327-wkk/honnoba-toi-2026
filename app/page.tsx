import { Client } from '@/components/Client';

export default function Page() {
  return <Client site={process.env.NEXT_PUBLIC_SITE_URL ?? ''} paid={process.env.GEMINI_PAID === '1'} />;
}
