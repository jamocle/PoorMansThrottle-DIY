# Poor Man's Extender firmware publishing

PME public distribution supports only ESP32-S3 N16R8 native USB (Lonely Style):
16 MB flash, 8 MB OPI PSRAM, `app3M_fat9M_16MB` partition scheme.
The Cam Style UART profile remains a local development target only.

## First installation of this patch

Copy `tools/poormansextender-task.sh` into the existing PMT development
repository and the files in `installer/` into the sibling Diy repository.
The initial `@pme-firmware-versions.json` has no published boards or releases;
do not replace an established PME catalog with this empty seed on future updates.

Use option **31** (Build/Export/Deploy ESP32-S3 N16R8 native USB) or
**100** (all public PME targets). Both build the same supported profile.
Command-line equivalents: `deploy-s3-native` and `deploy-all`.

Option 31 previously packaged both locally exported profiles. Remove or update
any saved macros that used 31 for that old operation before running them.
Options 19–30 and the source ZIP option 4 are unchanged.

## Release workflow

The script reads `PME_FW_VERSION` from `PoorMansExtender/PmeVersion.h`.
Public version strings and folder names contain the firmware version only.
Revision remains part of the local build export and is not published.

Before compiling, choose the dropdown default. On the first release, the
default is the new version; on subsequent releases, pressing Enter selects the
previous latest version. A specific available version can be selected instead.

The script builds using the existing native USB profile, isolated ESP32 core
and NimBLE versions, private mesh library, and required PME compilation flag.
It verifies four nonempty binaries, flash offsets against generated
`flash_args` (or the exact contents at those offsets in the merged image),
and application size against the 3 MB partition. If evidence is missing or
inconsistent, deployment stops. The merged image is never distributed.

The destination is `firmware/pme/s3-n16r8/<version>/`:

| Binary | Offset |
|---|---:|
| PoorMansExtender.ino.bootloader.bin | 0x0000 |
| PoorMansExtender.ino.partitions.bin | 0x8000 |
| boot_app0.bin | 0xE000 |
| PoorMansExtender.ino.bin | 0x10000 |

The release catalog records `latest`, `dropdownDefault`, and `versions`.
All previously published versions remain available. Like the existing HID
workflow, rebuilding the same version replaces that version's binaries;
increment the firmware version when a distinct historical release is required.
Catalog changes detected during compilation abort deployment. A failed
build or validation does not update the website catalog.

After a successful deployment, inspect the Diy repository diff and validate
the firmware on a physical Lonely Style board. Check both latest and specific
version installation from the HTTPS installer before publishing the Diy changes.
Normal updates should preserve configuration; do not select erase flash if
you need to retain bank membership. No Git commit or push is performed by
the task script.

PMT and HID firmware paths, catalogs and installer behavior are independent.
