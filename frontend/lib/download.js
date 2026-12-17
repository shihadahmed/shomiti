/**
 * Download a file from a URL, preserving the original filename.
 * Works around browser restrictions on cross-origin downloads by fetching
 * as a Blob and creating an object URL.
 */
import { useAuthStore } from './auth';

export async function downloadFile(url, fileName) {
  try {
    const token = useAuthStore.getState()?.token;
    const headers = { 'X-Requested-With': 'XMLHttpRequest' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(url, {
      credentials: 'include',
      headers,
    });

    if (!response.ok) {
      throw new Error(`Download failed: ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';
    const arrayBuffer = await response.arrayBuffer();

    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw new Error('Downloaded file is empty');
    }

    // Check if the response is accidentally JSON or HTML instead of a PDF/file
    if (fileName.toLowerCase().endsWith('.pdf') && !contentType.includes('application/pdf')) {
      const preview = new TextDecoder().decode(arrayBuffer.slice(0, 200));
      console.error('Expected PDF but received:', contentType, preview);
      throw new Error('Server did not return a valid PDF file');
    }

    const blob = new Blob([arrayBuffer], {
      type: contentType || 'application/octet-stream',
    });
    const blobUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();

    // Give browser enough time to start the download before revoking URL
    setTimeout(() => {
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    }, 2000);
  } catch (error) {
    console.error('Download failed:', error);
    throw error;
  }
}