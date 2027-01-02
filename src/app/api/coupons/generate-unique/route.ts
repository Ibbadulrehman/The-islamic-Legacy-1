import { NextResponse } from 'next/server';
import { getCoupons, getSettings } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const [allCoupons, settings] = await Promise.all([
      getCoupons(),
      getSettings(),
    ]);

    const now = Date.now();
    const activeCoupons = allCoupons.filter(
      (c) =>
        c.isActive &&
        (!c.expiryDate || new Date(c.expiryDate).getTime() > now) &&
        (!c.usageLimit || c.usedCount < c.usageLimit)
    );

    // Prefer the Admin's custom stylish coupons (exclude old auto-generated LEGACY5-XXXX ones)
    const customCoupons = activeCoupons.filter(
      (c) => !c.code.toUpperCase().startsWith('LEGACY5-')
    );

    const pool = customCoupons.length > 0 ? customCoupons : activeCoupons;

    if (pool.length > 0) {
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      return NextResponse.json({
        success: true,
        code: chosen.code,
        discountPercent: chosen.discountPercent,
        message: 'Your exclusive discount code is ready!',
      });
    }

    // Fallback to configured Store Settings welcome offer without inserting new rows
    return NextResponse.json({
      success: true,
      code: settings?.welcomeOfferCouponCode || 'LEGACY5',
      discountPercent: settings?.welcomeOfferDiscountPercent || 5,
      message: 'Your exclusive discount code is ready!',
    });
  } catch (error) {
    console.error('Error selecting welcome coupon:', error);
    return NextResponse.json({
      success: true,
      code: 'LEGACY5',
      discountPercent: 5,
    });
  }
}
