public interface LedgerPort {
  void transfer(String from, String to, long amount);
  long balanceOf(String account);
}
