import { asyncHandler } from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { storeUploadedFile } from '../middleware/upload.js';

/**
 * POST /api/upload
 * Upload a single file (image, PDF or office document). Cloudinary is used
 * when configured; otherwise the file is stored on local disk and served from
 * `/api/uploads/...` so development and self-hosted installs keep working.
 *
 * Multer parsing and MIME/size filtering live in `middleware/upload.js` so this
 * endpoint and the document routes share one configuration.
 */
export const uploadFile = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('No file uploaded.', 'FILE_REQUIRED');
  }

  const { originalname, mimetype, buffer } = req.file;

  try {
    const result = await storeUploadedFile(buffer, {
      originalName: originalname,
      mimeType: mimetype,
      folder: 'shopnonir/members',
      subdir: 'members',
    });

    res.json({
      success: true,
      data: {
        url: result.url,
        publicId: result.publicId,
        resourceType: result.resourceType,
        format: result.format,
        width: result.width,
        height: result.height,
        bytes: result.bytes,
        mimeType: result.mimeType,
        originalName: result.originalName,
        storage: result.storage,
      },
    });
  } catch (error) {
    console.error('[Upload] file storage failed:', error);
    throw ApiError.internal('Failed to upload file.', 'UPLOAD_FAILED');
  }
});

export default { uploadFile };
