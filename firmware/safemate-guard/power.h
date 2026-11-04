#pragma once
namespace power {
void begin();
float volts();  // battery voltage (averaged)
int percent();  // 0-100, or -1 if the divider is not connected
}  // namespace power
