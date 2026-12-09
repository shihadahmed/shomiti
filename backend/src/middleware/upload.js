import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import config, { backendRoot } from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import cloudinary, { isCloudinaryConfigured } from '../config/cloudinary.js';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const PAYMENT_SLIP_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'application/pdf',
]);

/** Single source of truth for the upload size ceiling (client must stay under this). */
export const MAX_FILE_SIZE = config.maxUploadBytes;
export const MAX_SLIP_SIZE = Math.min(config.maxUploadBytes, 5 * 1024 * 1024);
export const PAYMENT_SLIP_MIME_VALUES = [...PAYMENT_SLIP_MIME_TYPES];

export const PUBLIC_UPLOAD_ROOT = path.join(backendRoot, 'uploads');
export const PRIVATE_UPLOAD_ROOT = path.join(backendRoot, 'private-uploads');

const fileFilter = (_req, file, cb) => {
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return cb(
      ApiError.badRequest(
        'Unsupported file type. Upload an image, PDF, Word or Excel file.',
        'UPLOAD_TYPE_NOT_ALLOWED',
      ),
    );
  }
  return cb(null, true);
};

// Use memory storage for Cloudinary upload
const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
});

export const uploadSingle = (field = 'file') => upload.single(field);
export const allowedMimeTypes = [...ALLOWED_MIME_TYPES];

const slipFileFilter = (_req, file, cb) => {
  if (!PAYMENT_SLIP_MIME_TYPES.has(file.mimetype)) {
    return cb(
      ApiError.badRequest(
        'Payment slips must be a JPG, PNG or PDF file.',
        'SLIP_TYPE_NOT_ALLOWED',
      ),
    );
  }
  return cb(null, true);
};

const slipUpload = multer({
  storage,
  fileFilter: slipFileFilter,
  limits: { fileSize: MAX_SLIP_SIZE, files: 1 },
});

export const uploadSlipSingle = (field = 'slip') => slipUpload.single(field);

/** Store a file in Cloudinary, falling back to local disk when unavailable. */
export async function storeUploadedFile(
  buffer,
  {
    originalName,
    mimeType,
    folder = 'shopnonir/documents',
    privateStorage = false,
    subdir = 'documents',
  } = {},
) {
  if (isCloudinaryConfigured) {
    try {
      const result = await uploadToCloudinary(buffer, {
        originalName,
        mimeType,
        folder,
      });
      return {
        url: result.secure_url,
        publicId: result.public_id,
        resourceType: result.resource_type,
        format: result.format,
        bytes: result.bytes,
        mimeType,
        originalName,
        storage: 'cloudinary',
      };
    } catch (error) {
      console.warn(`[upload] Cloudinary unavailable, using local storage: ${error.message}`);
    }
  }

  const root = privateStorage ? PRIVATE_UPLOAD_ROOT : PUBLIC_UPLOAD_ROOT;
  const safeSubdir = String(subdir)
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((segment) => segment.replace(/[^a-zA-Z0-9_-]/g, '_'))
    .join(path.sep);
  const directory = path.join(root, safeSubdir);
  await fs.mkdir(directory, { recursive: true });

  const fileName = `${Date.now()}-${crypto.randomUUID()}${fileExtension(originalName, mimeType)}`;
  const localPath = path.join(directory, fileName);
  await fs.writeFile(localPath, buffer);

  const urlPath = safeSubdir.split(path.sep).join('/');
  return {
    url: privateStorage
      ? `/private-uploads/${urlPath}/${fileName}`
      : `/api/uploads/${urlPath}/${fileName}`,
    publicId: null,
    resourceType: mimeType?.startsWith('image/') ? 'image' : 'raw',
    format: path.extname(fileName).slice(1),
    bytes: buffer?.length || 0,
    mimeType,
    originalName,
    storage: 'local',
    localPath,
  };
}

/** Persist a manual payment slip (JPG/PNG/PDF, max 5MB). */
export async function storePaymentSlip(file, { memberId } = {}) {
  if (!file?.buffer) {
    throw ApiError.badRequest('Please choose a payment slip to upload.', 'SLIP_REQUIRED');
  }
  if (!PAYMENT_SLIP_MIME_TYPES.has(file.mimetype)) {
    throw ApiError.badRequest(
      'Payment slips must be a JPG, PNG or PDF file.',
      'SLIP_TYPE_NOT_ALLOWED',
    );
  }
  if (file.size > MAX_SLIP_SIZE) {
    throw ApiError.badRequest('Payment slip must not exceed 5MB.', 'SLIP_TOO_LARGE');
  }

  return storeUploadedFile(file.buffer, {
    originalName: file.originalname,
    mimeType: file.mimetype,
    folder: `shopnonir/payments/${memberId || 'unknown'}/slips`,
    privateStorage: true,
    subdir: `payment-slips/${memberId || 'unknown'}`,
  });
}

const MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

function fileExtension(originalName, mimeType) {
  const extension = path.extname(String(originalName || '')).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/.test(extension)) return extension;
  return MIME_EXTENSIONS[mimeType] || '.bin';
}

/**
 * Upload buffer to Cloudinary
 * @param {Buffer} buffer - File buffer
 * @param {Object} options - { originalName, mimeType, folder }
 * @returns {Promise<Object>} Cloudinary upload result
 */
export async function uploadToCloudinary(buffer, { originalName, mimeType, folder = 'shopnonir/documents' }) {
  if (!isCloudinaryConfigured) {
    throw new Error('Cloudinary not configured. Set a valid CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.');
  }

  const isPdf = mimeType === 'application/pdf';
  const isImage = mimeType.startsWith('image/');
  const isDocument = ['application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(mimeType);

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: isImage ? 'image' : 'raw',
        public_id: `${Date.now()}-${originalName.split('.')[0]}`,
        use_filename: true,
        unique_filename: true,
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      },
    );
    uploadStream.end(buffer);
  });
}

export default upload;