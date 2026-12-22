package com.whisperaero.app;

import android.os.ParcelFileDescriptor;

interface IShizukuInstaller {
    int installApk(in ParcelFileDescriptor pfd, long sizeBytes);
    void destroy();
}
