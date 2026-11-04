#pragma once
// SIM800L on UART1, in its own task: sending an SMS takes seconds and must never block the buttons.
#include <string>

namespace modem {
void begin();
// Queues an SMS (split into parts of 160 characters). False if the queue is full.
bool sendSms(const char* phone, const std::string& text);
// A trusted person replied "OK": their number (normalised). Call until it returns false.
bool takeAck(char* phoneOut);
bool ready();       // modem answers and is registered on the network
int signal();       // 0-31 (99 = unknown)
int queued();       // SMS waiting to be sent
// For the serial console: raw AT command, answer printed to Serial.
void passthrough(const char* cmd);
}  // namespace modem
