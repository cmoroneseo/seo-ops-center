import { notFound } from 'next/navigation'
import { Geist } from 'next/font/google'
import Home from '@/components/home-prototype/Home'

const geist = Geist({ subsets: ['latin'], variable: '--font-ops' })

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound();
  return <div className={`ops-preview ops-cobalt ${geist.variable}`} style={{background:'#F6F8FC',color:'#101933',colorScheme:'light'}}>
    <Home />
  </div>
}
