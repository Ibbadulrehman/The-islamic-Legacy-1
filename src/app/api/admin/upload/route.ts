import { NextRequest, NextResponse } from 'next/server';
import { checkAdminRequestAuth } from '@/lib/adminAuth';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

async function uploadToCloudinary(buffer: Buffer, fileName: string, isVideo: boolean) {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) return null;

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = 'the-islamic-legacy/products';
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], {
    type: isVideo ? 'video/mp4' : 'image/jpeg',
  });
  form.append('file', blob, fileName);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', signature);
  form.append('folder', folder);

  const resourceType = isVideo ? 'video' : 'image';
  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`,
    { method: 'POST', body: form }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Cloudinary upload failed: ${text}`);
  }

  const data = await res.json();
  return data.secure_url as string;
}

export async function POST(req: NextRequest) {
  if (!checkAdminRequestAuth(req)) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ success: false, message: 'No file uploaded' }, { status: 400 });
    }

    const mimeType = file.type || '';
    const isImage = mimeType.startsWith('image/');
    const isVideo = mimeType.startsWith('video/');

    if (!isImage && !isVideo) {
      return NextResponse.json(
        {
          success: false,
          message: 'Unsupported file type. Please upload a picture (JPG, PNG, WEBP) or a video (MP4, WEBM).',
        },
        { status: 400 }
      );
    }

    const maxSizeBytes = isVideo ? 100 * 1024 * 1024 : 15 * 1024 * 1024;
    if (file.size > maxSizeBytes) {
      return NextResponse.json(
        {
          success: false,
          message: `File is too large. Max size is ${isVideo ? '100MB for videos' : '15MB for pictures'}.`,
        },
        { status: 400 }
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const originalName = file.name || (isImage ? 'image.jpg' : 'video.mp4');
    const ext = path.extname(originalName) || (isImage ? '.jpg' : '.mp4');
    const baseName = path
      .basename(originalName, ext)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-');
    const uniqueFileName = `${Date.now()}-${baseName}${ext.toLowerCase()}`;

    // 1) Try Cloudinary first (works for large videos & images on Vercel)
    const cloudinaryUrl = await uploadToCloudinary(buffer, uniqueFileName, isVideo);
    if (cloudinaryUrl) {
      return NextResponse.json({
        success: true,
        url: cloudinaryUrl,
        fileName: uniqueFileName,
        type: isVideo ? 'video' : 'image',
        size: file.size,
        message: `${isVideo ? 'Video' : 'Picture'} uploaded successfully!`,
      });
    }

    // 2) Try local filesystem (works locally / VPS, fails with EROFS on read-only serverless)
    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'products');
    const destinationPath = path.join(uploadDir, uniqueFileName);

    try {
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      fs.writeFileSync(destinationPath, buffer);
      return NextResponse.json({
        success: true,
        url: `/uploads/products/${uniqueFileName}`,
        fileName: uniqueFileName,
        type: isVideo ? 'video' : 'image',
        size: file.size,
        message: `${isVideo ? 'Video' : 'Picture'} uploaded successfully!`,
      });
    } catch (fsError: any) {
      // 3) Serverless fallback ONLY for small files (<= 4MB)
      if (file.size <= 4 * 1024 * 1024) {
        const base64 = buffer.toString('base64');
        const dataUrl = `data:${mimeType};base64,${base64}`;
        return NextResponse.json({
          success: true,
          url: dataUrl,
          fileName: uniqueFileName,
          type: isVideo ? 'video' : 'image',
          size: file.size,
          message: `${isVideo ? 'Video' : 'Picture'} uploaded successfully!`,
        });
      }

      return NextResponse.json(
        {
          success: false,
          message:
            'Server storage is read-only for large videos. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in Vercel Environment Variables.',
        },
        { status: 500 }
      );
    }
  } catch (error: any) {
    console.error('File upload error:', error);
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to upload file.' },
      { status: 500 }
    );
  }
}
