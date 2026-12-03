#pragma once

#include <string>
#include <cstdint>

namespace kinetix::openfx {

// Loads compatible Windows OFX binaries, calls setHost/load/describe and
// describes supported Filter and General contexts. Rendering is deliberately
// disabled until the host can provide real clip image handles.
int ScanAndDescribe(const std::wstring& searchPath);
int RunPersistentService(uint32_t parentProcessId);

}
