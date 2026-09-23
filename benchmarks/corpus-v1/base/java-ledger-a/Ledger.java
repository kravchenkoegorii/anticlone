import java.util.HashMap;
import java.util.Map;

public final class Ledger {
  private final Map<String, Integer> balances = new HashMap<>();
  public void transfer(String from, String to, int amount) {
    if (amount <= 0 || balances.getOrDefault(from, 0) < amount) throw new IllegalArgumentException();
    balances.put(from, balances.get(from) - amount);
    balances.merge(to, amount, Integer::sum);
  }
  public int balanceOf(String account) { return balances.getOrDefault(account, 0); }
}
