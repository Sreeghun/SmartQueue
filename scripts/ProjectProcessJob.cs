// A Windows job contains one launcher and all of its service processes.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

internal static class ProjectProcessNative
{
    [DllImport("kernel32.dll", SetLastError = true)]
    internal static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetInformationJobObject(
        SafeFileHandle job, int informationClass, ref ExtendedLimits limits, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);

    [StructLayout(LayoutKind.Sequential)]
    internal struct BasicLimits
    {
        internal long PerProcessUserTimeLimit;
        internal long PerJobUserTimeLimit;
        internal uint LimitFlags;
        internal UIntPtr MinimumWorkingSetSize;
        internal UIntPtr MaximumWorkingSetSize;
        internal uint ActiveProcessLimit;
        internal UIntPtr Affinity;
        internal uint PriorityClass;
        internal uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct ExtendedLimits
    {
        internal BasicLimits Basic;
        internal ulong ReadOperationCount;
        internal ulong WriteOperationCount;
        internal ulong OtherOperationCount;
        internal ulong ReadTransferCount;
        internal ulong WriteTransferCount;
        internal ulong OtherTransferCount;
        internal UIntPtr ProcessMemoryLimit;
        internal UIntPtr JobMemoryLimit;
        internal UIntPtr PeakProcessMemoryUsed;
        internal UIntPtr PeakJobMemoryUsed;
    }
}

public static class ProjectProcessJob
{
    public static SafeFileHandle AttachCurrentProcess()
    {
        const uint killOnJobClose = 0x2000;
        const int extendedLimitInformation = 9;
        var limits = new ProjectProcessNative.ExtendedLimits();
        limits.Basic.LimitFlags = killOnJobClose;
        var job = ProjectProcessNative.CreateJobObject(IntPtr.Zero, null);
        try
        {
            if (job.IsInvalid ||
                !ProjectProcessNative.SetInformationJobObject(job, extendedLimitInformation, ref limits,
                    (uint)Marshal.SizeOf(typeof(ProjectProcessNative.ExtendedLimits))))
                throw new Win32Exception(Marshal.GetLastWin32Error());

            using (var process = Process.GetCurrentProcess())
                if (!ProjectProcessNative.AssignProcessToJobObject(job, process.Handle))
                    throw new Win32Exception(Marshal.GetLastWin32Error());

            return job;
        }
        catch
        {
            job.Dispose();
            throw;
        }
    }
}
