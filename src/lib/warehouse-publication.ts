export function warehouseConflict(error: unknown): Response | null {
    if (!(error instanceof Error) || !/BLOG_WAREHOUSE_DISPATCH_REQUIRED|NEW_POST_MUST_BE_DRAFT|PUBLISH_REQUIRES_READY_TWIN/.test(error.message)) return null;
    return Response.json({
        code: 'WAREHOUSE_REQUIRED',
        error: 'Simpan artikel sebagai draf. Verifikasi dan distribusi tersedia di gudang konten pada Content Board.'
    }, { status: 409 });
}
