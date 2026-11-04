#pragma once
// Incoming SMS from the SIM800L (text mode, AT+CNMI=2,2 pushes them as "+CMT: ..." lines).
namespace sm {

// `+CMT: "+8801711000011","","26/10/31,17:45:12+24"` -> "+8801711000011". False if not a BD mobile.
bool parseCmtSender(const char* line, char* phoneOut);

// Does this reply mean "I'm coming"? (OK, YES, COMING, ASCHI ...; case and punctuation ignored)
bool isAckReply(const char* body);

}  // namespace sm
