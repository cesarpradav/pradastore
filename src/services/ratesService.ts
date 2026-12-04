export interface LiveRateResult {
  rate: number;
  date: string;
  formattedDate: string;
  effectiveDate?: string;
  effectiveDateFormatted?: string;
  isTomorrowRate?: boolean;
  source: string;
  success: boolean;
}

export interface FetchRatesResponse {
  bcv: LiveRateResult | null;
  sale: LiveRateResult | null;
  paralelo?: LiveRateResult | null;
  source?: string;
}

const BCV_SUPABASE_URL = 'https://jkzsajxrxcnrwaqsskcs.supabase.co';
const BCV_SUPABASE_KEY = 'sb_publishable_9aWH_-Kngvu75coxx59G9g_iV0BS4g2';

// Fallback directo desde el navegador si /api/rates falla o no responde
async function fetchRatesClientFallback(): Promise<any | null> {
  try {
    const [bcvRes, dolarApiRes] = await Promise.allSettled([
      fetch(
        `${BCV_SUPABASE_URL}/rest/v1/tasas_bcv?select=id,moneda,tasa,fecha_valor,created_at&order=id.desc&limit=5`,
        {
          headers: {
            apikey: BCV_SUPABASE_KEY,
            Authorization: `Bearer ${BCV_SUPABASE_KEY}`,
          },
        }
      ).then((r) => (r.ok ? r.json() : null)),
      fetch('https://ve.dolarapi.com/v1/dolares').then((r) => (r.ok ? r.json() : null)),
    ]);

    const bcvRows = bcvRes.status === 'fulfilled' && Array.isArray(bcvRes.value) ? bcvRes.value : [];
    const usdRow = bcvRows.find((r: any) => !r.moneda || r.moneda.toUpperCase() === 'USD') || bcvRows[0];
    const dolarList = dolarApiRes.status === 'fulfilled' && Array.isArray(dolarApiRes.value) ? dolarApiRes.value : [];
    const oficialObj = dolarList.find((d: any) => d.fuente === 'oficial');
    const paraleloObj = dolarList.find((d: any) => d.fuente === 'paralelo');

    const bcvRate = usdRow ? parseFloat(usdRow.tasa) : (oficialObj?.promedio || 0);
    const paraleloRate = paraleloObj?.promedio ? parseFloat(Number(paraleloObj.promedio).toFixed(2)) : 0;

    if (!bcvRate && !paraleloRate) return null;

    return {
      source: usdRow ? 'Supabase (BCV) + DolarApi' : 'DolarApi',
      supabase_connected: !!usdRow,
      rates: {
        bcv: {
          rate: bcvRate,
          effective_date: usdRow?.fecha_valor || oficialObj?.fechaActualizacion || null,
          updated_at: usdRow?.created_at || oficialObj?.fechaActualizacion || new Date().toISOString(),
          source: usdRow ? 'Supabase DB (tasas_bcv)' : 'BCV Oficial (DolarApi)',
        },
        binance: {
          rate: paraleloRate,
          source: 'Mercado Paralelo (DolarApi)',
          updated_at: paraleloObj?.fechaActualizacion || new Date().toISOString(),
        },
        paralelo: {
          rate: paraleloRate,
          updated_at: paraleloObj?.fechaActualizacion || new Date().toISOString(),
        },
      },
    };
  } catch (err) {
    console.error('Error en fallback directo de tasas:', err);
    return null;
  }
}

export async function fetchLiveRates(forceRefresh = false): Promise<FetchRatesResponse | null> {
  try {
    let data: any = null;
    try {
      const res = await fetch(`/api/rates${forceRefresh ? '?refresh=true' : ''}`);
      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          data = await res.json();
        }
      }
    } catch {
      // Si /api/rates falla, usamos el fallback directo del navegador
    }

    if (!data || (!data.rates?.bcv?.rate && !data.rates?.binance?.rate)) {
      data = await fetchRatesClientFallback();
    }

    if (!data) return null;

    const bcvRate = data.rates?.bcv?.rate || 0;
    const binanceRate = data.rates?.binance?.rate || data.rates?.paralelo?.rate || 0;
    const paraleloRate = data.rates?.paralelo?.rate || 0;
    const rawEffectiveDate = data.rates?.bcv?.effective_date;

    let isTomorrowRate = false;
    let effectiveDateFormatted: string | undefined = undefined;

    if (rawEffectiveDate && typeof rawEffectiveDate === 'string') {
      try {
        const now = new Date();
        const caracasToday = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Caracas',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(now);

        // Parseo de fechas en español (ej. "Lunes, 21 Septiembre 2026") o ISO
        const monthsMap: Record<string, number> = {
          enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
          julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11
        };
        const match = rawEffectiveDate.match(/(\d{1,2})\s+(?:de\s+)?([A-Za-zñÑáéíóúÁÉÍÓÚ]+)\s+(?:de\s+)?(\d{4})/i);
        if (match) {
          const day = parseInt(match[1], 10);
          const monthIndex = monthsMap[match[2].toLowerCase()] ?? 8;
          const year = parseInt(match[3], 10);
          const isoStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          isTomorrowRate = isoStr > caracasToday;
          effectiveDateFormatted = new Date(year, monthIndex, day).toLocaleDateString('es-VE', { weekday: 'short', day: '2-digit', month: 'short' });
        } else if (rawEffectiveDate.includes('-')) {
          const isoPart = rawEffectiveDate.split('T')[0];
          isTomorrowRate = isoPart > caracasToday;
          const dateObj = new Date(rawEffectiveDate);
          if (!isNaN(dateObj.getTime())) {
            effectiveDateFormatted = dateObj.toLocaleDateString('es-VE', { weekday: 'short', day: '2-digit', month: 'short' });
          }
        }
      } catch (e) {
        console.error('Error parsing effective date:', e);
      }
    }

    return {
      bcv: bcvRate > 0 ? {
        rate: bcvRate,
        date: data.rates.bcv?.updated_at || new Date().toISOString(),
        formattedDate: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }),
        effectiveDate: rawEffectiveDate,
        effectiveDateFormatted,
        isTomorrowRate,
        source: data.rates.bcv?.source || (data.supabase_connected ? 'Supabase DB (tasas_bcv)' : 'BCV Oficial'),
        success: true
      } : null,
      sale: binanceRate > 0 ? {
        rate: binanceRate,
        date: data.rates.binance?.updated_at || new Date().toISOString(),
        formattedDate: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }),
        source: data.rates.binance?.source || 'Binance P2P / Paralelo',
        success: true
      } : null,
      paralelo: paraleloRate > 0 ? {
        rate: paraleloRate,
        date: data.rates.paralelo?.updated_at || new Date().toISOString(),
        formattedDate: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }),
        source: 'Paralelo',
        success: true
      } : null,
      source: data.source
    };
  } catch (err) {
    console.error('Error en fetchLiveRates:', err);
    return null;
  }
}
